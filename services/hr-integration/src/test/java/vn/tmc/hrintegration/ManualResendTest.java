package vn.tmc.hrintegration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import vn.tmc.hrintegration.adapter.out.inmem.InMemorySyncLogRepository;
import vn.tmc.hrintegration.adapter.out.inmem.SimulatedHrPayrollAdapter;
import vn.tmc.hrintegration.application.port.in.ResendNotAllowedException;
import vn.tmc.hrintegration.application.port.in.SyncRecordNotFoundException;
import vn.tmc.hrintegration.application.port.out.IHrPayrollPort;
import vn.tmc.hrintegration.application.port.out.IHrPayrollPort.LookupResult;
import vn.tmc.hrintegration.application.port.out.IHrPayrollPort.SubmitResult;
import vn.tmc.hrintegration.application.usecase.SyncAttendanceEventUseCase;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.kernel.EventEnvelope;
import vn.tmc.platform.kernel.Ids;

/** FR-30: a person triggers a resend now; it never creates a duplicate at HR. */
class ManualResendTest {
  private final AtomicReference<Instant> now =
      new AtomicReference<>(Instant.parse("2026-11-27T02:00:00Z"));
  private final InMemorySyncLogRepository log = new InMemorySyncLogRepository();
  private final SimulatedHrPayrollAdapter simulated = new SimulatedHrPayrollAdapter();
  private final List<String> calls = new CopyOnWriteArrayList<>();
  private final IHrPayrollPort hr =
      new IHrPayrollPort() {
        @Override
        public LookupResult lookup(UUID batchId) {
          calls.add("lookup");
          return simulated.lookup(batchId);
        }

        @Override
        public SubmitResult submit(Submission submission) {
          calls.add("submit");
          return simulated.submit(submission);
        }
      };
  private final SyncAttendanceEventUseCase sync = new SyncAttendanceEventUseCase(log, hr, now::get);

  private UUID sentWith(SubmitResult result) {
    var id = Ids.uuidV7();
    simulated.respondWith(result);
    sync.handle(
        new EventEnvelope(
            Ids.uuidV7(),
            "AttendanceConfirmed",
            1,
            id,
            1,
            now.get(),
            "c",
            "attendance-edge",
            "BD",
            "BD-GATE-01",
            Map.of(
                "employeeUuid", UUID.randomUUID().toString(),
                "direction", "ENTRY",
                "scannedAt", "2026-11-27T01:00:00Z")));
    calls.clear();
    return id;
  }

  @Test
  void should_look_up_an_unknown_row_before_resending_it_with_the_same_key() {
    var id = sentWith(SubmitResult.TIMEOUT);
    simulated.respondWith(SubmitResult.ACCEPTED); // lookup answers NOT_FOUND: HR never got it

    var after = sync.resend(id); // before its backoff is over: no waiting for the job

    assertThat(calls).containsExactly("lookup", "submit");
    assertThat(after.status()).isEqualTo(SyncStatus.SYNCED);
    assertThat(after.attempts()).isEqualTo(2);
    assertThat(simulated.received()).extracting(s -> s.batchId()).containsExactly(id, id);
  }

  @Test
  void should_settle_an_unknown_row_from_the_lookup_without_sending_it_again() {
    var id = sentWith(SubmitResult.TIMEOUT);
    simulated.respondToLookupWith(LookupResult.ACCEPTED);

    var after = sync.resend(id);

    assertThat(calls).containsExactly("lookup");
    assertThat(after.status()).isEqualTo(SyncStatus.SYNCED);
    assertThat(simulated.received()).hasSize(1);
  }

  @Test
  void should_resend_a_failed_row_because_a_person_asked_for_it() {
    var id = sentWith(SubmitResult.REJECTED);
    assertThat(log.find(id).orElseThrow().status()).isEqualTo(SyncStatus.FAILED);
    simulated.respondWith(SubmitResult.ACCEPTED); // the data was fixed at HR

    var after = sync.resend(id);

    assertThat(calls).containsExactly("submit");
    assertThat(after.status()).isEqualTo(SyncStatus.SYNCED);
    assertThat(after.lastError()).isNull();
    assertThat(simulated.received()).extracting(s -> s.batchId()).containsExactly(id, id);
  }

  @Test
  void should_resend_a_retry_pending_row_now() {
    var id = sentWith(SubmitResult.REFUSED);
    simulated.respondWith(SubmitResult.ACCEPTED);

    var after = sync.resend(id);

    assertThat(calls).containsExactly("submit");
    assertThat(after.status()).isEqualTo(SyncStatus.SYNCED);
    assertThat(after.nextAttemptAt()).isNull();
  }

  @Test
  void should_refuse_a_synced_or_in_progress_row_and_an_unknown_event() {
    var synced = sentWith(SubmitResult.ACCEPTED);
    var running = sentWith(SubmitResult.ACCEPTED);
    log.save(log.find(running).orElseThrow().with(SyncStatus.IN_PROGRESS, null, now.get()));

    assertThatThrownBy(() -> sync.resend(synced))
        .isInstanceOf(ResendNotAllowedException.class)
        .extracting(e -> ((ResendNotAllowedException) e).status())
        .isEqualTo(SyncStatus.SYNCED);
    assertThatThrownBy(() -> sync.resend(running)).isInstanceOf(ResendNotAllowedException.class);
    assertThatThrownBy(() -> sync.resend(UUID.randomUUID()))
        .isInstanceOf(SyncRecordNotFoundException.class);
    assertThat(calls).isEmpty();
  }
}
