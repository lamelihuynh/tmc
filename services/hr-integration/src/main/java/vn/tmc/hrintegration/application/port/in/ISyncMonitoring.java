package vn.tmc.hrintegration.application.port.in;

import java.util.List;
import java.util.UUID;
import vn.tmc.hrintegration.domain.PayrollDeadline;
import vn.tmc.hrintegration.domain.SyncRecord;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.security.Principal;

/**
 * UC-09 / FR-30: HR Staff and System Administrator watch the sync state, the payroll deadline and
 * trigger a resend. Every other role gets AccessDeniedException.
 */
public interface ISyncMonitoring {
  List<SyncRecord> byStatus(Principal caller, SyncStatus status);

  /** Where the period due next stands against its 12:00 deadline (NFR-08). */
  PayrollDeadline deadline(Principal caller);

  /**
   * Resends one row now (FAILED, UNKNOWN or RETRY_PENDING) and returns it as it is afterwards.
   *
   * @throws SyncRecordNotFoundException no row for {@code eventId}
   * @throws ResendNotAllowedException the row is SYNCED, still in progress or cannot be resent
   */
  SyncRecord resend(Principal caller, UUID eventId);
}
