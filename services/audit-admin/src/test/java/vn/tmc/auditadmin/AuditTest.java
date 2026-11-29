package vn.tmc.auditadmin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.lang.reflect.Modifier;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import vn.tmc.auditadmin.adapter.out.inmem.InMemoryAuditStore;
import vn.tmc.auditadmin.application.port.out.IAuditStore;
import vn.tmc.auditadmin.application.usecase.AuditQueryService;
import vn.tmc.auditadmin.application.usecase.RecordAccessDeniedUseCase;
import vn.tmc.auditadmin.application.usecase.RecordAuditUseCase;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.auditadmin.domain.AuditFilter;
import vn.tmc.auditadmin.domain.AuditHashChain;
import vn.tmc.platform.kernel.EventEnvelope;
import vn.tmc.platform.kernel.IClock;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.messaging.IdempotentConsumer;
import vn.tmc.platform.messaging.InMemoryProcessedMessageStore;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.DataScope;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Role;

class AuditTest {
  private final InMemoryAuditStore store = new InMemoryAuditStore();
  private final RecordAuditUseCase record = new RecordAuditUseCase(store);
  private final AuditQueryService query = new AuditQueryService(store, record, IClock.system());
  private final Principal admin =
      new Principal(UUID.randomUUID(), Set.of(Role.SYSTEM_ADMIN), DataScope.all());

  private EventEnvelope audit(String action) {
    return new EventEnvelope(
        Ids.uuidV7(),
        "AuditRecorded",
        1,
        Ids.uuidV7(),
        1,
        Instant.now(),
        "c",
        "attendance-edge",
        "BD",
        "G",
        Map.of("action", action, "employeeUuid", UUID.randomUUID().toString()));
  }

  @Test
  void should_have_no_way_to_change_or_remove_history_through_the_store_port() {
    var names =
        Arrays.stream(IAuditStore.class.getDeclaredMethods())
            .filter(m -> Modifier.isPublic(m.getModifiers()))
            .map(m -> m.getName())
            .toList();

    assertThat(names)
        .noneMatch(
            n ->
                n.startsWith("update")
                    || n.startsWith("delete")
                    || n.startsWith("remove")
                    || n.startsWith("clear"));
  }

  @Test
  void should_store_an_audit_event_and_find_it_by_action() {
    record.handle(audit("MANUAL_OPEN_PENDING_VERIFICATION"));

    assertThat(query.search(admin, AuditFilter.byAction("MANUAL_OPEN_PENDING_VERIFICATION")))
        .hasSize(1);
  }

  @Test
  void should_keep_one_entry_when_the_same_message_is_delivered_twice() {
    var msg = audit("ACCESS_DENIED");
    var consumer =
        new IdempotentConsumer("audit-admin", new InMemoryProcessedMessageStore(), record::handle);

    consumer.accept(msg);
    consumer.accept(msg);
    record.handle(msg); // even bypassing the consumer table the message id keeps it unique

    assertThat(store.count()).isEqualTo(1);
  }

  @Test
  void should_ignore_events_that_are_not_audit_events() {
    record.handle(
        new EventEnvelope(
            Ids.uuidV7(),
            "AttendanceConfirmed",
            1,
            Ids.uuidV7(),
            1,
            Instant.now(),
            "c",
            "s",
            "BD",
            "G",
            Map.of()));

    assertThat(store.count()).isZero();
  }

  @Test
  void should_audit_the_search_itself() {
    query.search(admin, AuditFilter.any());

    assertThat(store.search(null, null, "AUDIT_QUERIED", null, null, 10)).hasSize(1);
  }

  @Test
  void should_forbid_everyone_but_the_system_admin_from_reading_audit() {
    var hr = new Principal(UUID.randomUUID(), Set.of(Role.HR_STAFF), DataScope.all());
    var guard = new Principal(UUID.randomUUID(), Set.of(Role.SECURITY_GUARD), DataScope.all());

    assertThatThrownBy(() -> query.search(hr, AuditFilter.any()))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> query.search(guard, AuditFilter.any()))
        .isInstanceOf(AccessDeniedException.class);
  }

  @Test
  void should_detect_a_modified_entry_through_the_hash_chain() {
    record.handle(audit("LOGIN_FAILED"));
    record.handle(audit("DEVICE_REVOKED"));
    record.handle(audit("MANUAL_OPEN_REQUESTED"));
    assertThat(store.verifyChain().valid()).isTrue();
    assertThat(store.verifyChain().checked()).isEqualTo(3);

    // what an attacker with write access to the storage could do: rewrite one stored entry
    var links = new ArrayList<AuditHashChain.Link>();
    AuditHashChain.Link previous = null;
    long seq = 1;
    for (var e : store.search(null, null, null, null, null, 10).reversed()) {
      previous = AuditHashChain.next(previous, seq++, e);
      links.add(previous);
    }
    assertThat(AuditHashChain.verify(links).valid()).isTrue();

    var second = links.get(1);
    var e = second.entry();
    var forged =
        new AuditEntry(
            e.entryId(),
            e.occurredAt(),
            e.source(),
            "LOGIN_SUCCEEDED",
            e.actor(),
            e.target(),
            e.details());
    links.set(1, new AuditHashChain.Link(second.seq(), forged, second.prevHash(), second.hash()));

    var result = AuditHashChain.verify(links);
    assertThat(result.valid()).isFalse();
    assertThat(result.brokenAt()).isEqualTo(second.seq());

    // recomputing the forged entry's own hash does not help: the next link no longer matches
    links.set(1, AuditHashChain.next(links.get(0), second.seq(), forged));
    assertThat(AuditHashChain.verify(links).brokenAt()).isEqualTo(links.get(2).seq());
  }

  @Test
  void should_record_the_actor_sent_by_the_producer() {
    var actor = UUID.randomUUID().toString();
    record.handle(
        new EventEnvelope(
            Ids.uuidV7(),
            "AuditRecorded",
            1,
            Ids.uuidV7(),
            1,
            Instant.now(),
            "c",
            "identity",
            "BD",
            "G",
            Map.of("action", "LOGIN_LOCKED", "actor", actor)));

    assertThat(query.search(admin, new AuditFilter(null, null, "LOGIN_LOCKED", actor, null)))
        .hasSize(1);
  }

  @Test
  void should_let_only_the_system_admin_verify_the_chain_and_audit_the_check() {
    record.handle(audit("LOGIN_FAILED"));
    var hr = new Principal(UUID.randomUUID(), Set.of(Role.HR_STAFF), DataScope.all());

    assertThat(query.verifyChain(admin).valid()).isTrue();
    assertThatThrownBy(() -> query.verifyChain(hr)).isInstanceOf(AccessDeniedException.class);
    assertThat(store.search(null, null, "AUDIT_CHAIN_VERIFIED", null, null, 10)).hasSize(1);
    assertThat(store.verifyChain().valid()).isTrue();
  }

  private void appendWithTarget(String action, String target) {
    store.append(
        new AuditEntry(Ids.uuidV7(), Instant.now(), "gate-station", action, "a", target, Map.of()));
  }

  @Test
  void should_find_entries_by_exact_target_only() {
    appendWithTarget("MANUAL_OPEN_REQUESTED", "gate:G1");
    appendWithTarget("DEVICE_REVOKED", "gate:G1");
    appendWithTarget("MANUAL_OPEN_REQUESTED", "gate:G10");

    assertThat(query.search(admin, AuditFilter.byTarget("gate:G1")))
        .extracting(AuditEntry::target)
        .containsExactly("gate:G1", "gate:G1");
    assertThat(query.search(admin, AuditFilter.byTarget("gate:G"))).isEmpty();
    assertThat(
            query.search(
                admin, new AuditFilter(null, null, "MANUAL_OPEN_REQUESTED", null, "gate:G10")))
        .hasSize(1);
  }

  @Test
  void should_treat_a_blank_filter_field_as_any() {
    appendWithTarget("DEVICE_REVOKED", "gate:G1");

    assertThat(query.search(admin, new AuditFilter(null, null, " ", "", ""))).hasSize(1);
  }

  @Test
  void should_export_with_the_filter_and_audit_the_export() {
    appendWithTarget("MANUAL_OPEN_REQUESTED", "gate:G1");
    appendWithTarget("MANUAL_OPEN_REQUESTED", "gate:G2");

    assertThat(query.export(admin, AuditFilter.byTarget("gate:G1"))).hasSize(1);

    assertThat(store.search(null, null, "AUDIT_EXPORTED", null, null, 10))
        .singleElement()
        .satisfies(
            e -> {
              assertThat(e.actor()).isEqualTo(admin.subject().toString());
              assertThat(e.target()).isEqualTo("target=gate:G1");
              assertThat(e.source()).isEqualTo("audit-admin");
            });
    assertThat(store.verifyChain().valid()).isTrue();
  }

  @Test
  void should_cap_the_export_at_5000_newest_entries() {
    for (int i = 0; i < AuditQueryService.EXPORT_LIMIT + 1; i++) {
      appendWithTarget("LOGIN_FAILED", "t");
    }

    assertThat(query.export(admin, AuditFilter.byAction("LOGIN_FAILED"))).hasSize(5000);
  }

  @Test
  void should_forbid_the_export_to_everyone_but_the_system_admin_without_auditing_it() {
    var hr = new Principal(UUID.randomUUID(), Set.of(Role.HR_STAFF), DataScope.all());

    assertThatThrownBy(() -> query.export(hr, AuditFilter.any()))
        .isInstanceOf(AccessDeniedException.class);
    assertThat(store.search(null, null, "AUDIT_EXPORTED", null, null, 10)).isEmpty();
  }

  @Test
  void should_record_who_was_denied_and_what_they_asked_for() {
    var hr = new Principal(UUID.randomUUID(), Set.of(Role.HR_STAFF), DataScope.all());

    new RecordAccessDeniedUseCase(record, IClock.system())
        .accessDenied(hr, "/admin/v1/audit/export");

    assertThat(store.search(null, null, "AUDIT_ACCESS_DENIED", null, null, 10))
        .singleElement()
        .satisfies(
            e -> {
              assertThat(e.actor()).isEqualTo(hr.subject().toString());
              assertThat(e.target()).isEqualTo("/admin/v1/audit/export");
            });
  }

  @Test
  void should_cut_a_long_filter_summary_to_the_stored_target_width() {
    query.search(admin, AuditFilter.byTarget("x".repeat(300)));

    assertThat(store.search(null, null, "AUDIT_QUERIED", null, null, 10))
        .singleElement()
        .satisfies(e -> assertThat(e.target()).hasSize(256).startsWith("target=xxx"));
  }

  @Disabled(
      "TODO Team D (NFR-02): search returns within 5 seconds and retention is at least 12 months")
  @Test
  void should_meet_the_query_time_and_retention_requirements() {}
}
