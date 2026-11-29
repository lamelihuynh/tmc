package vn.tmc.hrintegration.application.usecase;

import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import vn.tmc.hrintegration.application.port.in.ISyncMonitoring;
import vn.tmc.hrintegration.application.port.out.ISyncLogRepository;
import vn.tmc.hrintegration.domain.PayrollDeadline;
import vn.tmc.hrintegration.domain.SyncRecord;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Rbac;
import vn.tmc.platform.security.Role;

/** UC-09 names HR Staff as the actor and FR-30 the System Administrator: both are allowed. */
public class SyncMonitoringService implements ISyncMonitoring {
  private static final Logger LOG = LoggerFactory.getLogger(SyncMonitoringService.class);
  private static final Role[] ALLOWED = {Role.HR_STAFF, Role.SYSTEM_ADMIN};

  private final ISyncLogRepository log;
  private final PayrollDeadlineCheck deadline;
  private final SyncAttendanceEventUseCase sync;

  public SyncMonitoringService(
      ISyncLogRepository log, PayrollDeadlineCheck deadline, SyncAttendanceEventUseCase sync) {
    this.log = log;
    this.deadline = deadline;
    this.sync = sync;
  }

  @Override
  public List<SyncRecord> byStatus(Principal caller, SyncStatus status) {
    Rbac.requireRole(caller, ALLOWED);
    return log.byStatus(status);
  }

  @Override
  public PayrollDeadline deadline(Principal caller) {
    Rbac.requireRole(caller, ALLOWED);
    return deadline.status();
  }

  @Override
  public SyncRecord resend(Principal caller, UUID eventId) {
    Rbac.requireRole(caller, ALLOWED);
    LOG.warn("HR sync manual resend of {} requested by {}", eventId, caller.subject());
    var after = sync.resend(eventId);
    LOG.warn(
        "HR sync manual resend of {} by {}: now {} after {} attempt(s)",
        eventId,
        caller.subject(),
        after.status(),
        after.attempts());
    return after;
  }
}
