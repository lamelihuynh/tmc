package vn.tmc.auditadmin.application.usecase;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import vn.tmc.auditadmin.application.port.out.IAuditStore;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.platform.kernel.EventEnvelope;

/**
 * Turns AuditRecorded events into stored entries. The entry id is the event's messageId, so a
 * redelivered message cannot create a second entry even without the consumer dedupe table. The
 * actor is the payload's {@code actor} (AuditEvents), falling back to {@code employeeUuid} for
 * older producers. The store chains every entry by hash (AC-05).
 */
public class RecordAuditUseCase {
  /** audit_entries.target is VARCHAR(256) (Flyway V2). */
  static final int TARGET_MAX_LENGTH = 256;

  private final IAuditStore store;

  public RecordAuditUseCase(IAuditStore store) {
    this.store = store;
  }

  public void handle(EventEnvelope event) {
    if (!"AuditRecorded".equals(event.eventType())) {
      return;
    }
    Map<String, String> details = new HashMap<>();
    event.payload().forEach((k, v) -> details.put(k, String.valueOf(v)));
    store.append(
        new AuditEntry(
            event.messageId(),
            event.occurredAt(),
            event.source(),
            details.getOrDefault("action", "UNKNOWN"),
            details.getOrDefault("actor", details.get("employeeUuid")),
            event.eventId().toString(),
            details));
  }

  /**
   * Writes an entry about something that happened inside this service (for example a search). The
   * target often echoes caller input (a filter, a path), so it is cut to the stored column width
   * rather than failing the insert.
   */
  public void recordLocal(String action, String actor, String target, Instant at) {
    store.append(
        new AuditEntry(
            vn.tmc.platform.kernel.Ids.uuidV7(),
            at,
            "audit-admin",
            action,
            actor,
            fit(target),
            Map.of()));
  }

  static String fit(String target) {
    return target == null || target.length() <= TARGET_MAX_LENGTH
        ? target
        : target.substring(0, TARGET_MAX_LENGTH);
  }
}
