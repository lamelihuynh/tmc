package vn.tmc.auditadmin.application.usecase;

import vn.tmc.auditadmin.application.port.in.IRecordAccessDenied;
import vn.tmc.platform.kernel.IClock;
import vn.tmc.platform.security.Principal;

/** Writes AUDIT_ACCESS_DENIED: who was refused and what they asked for (NFR-01). */
public class RecordAccessDeniedUseCase implements IRecordAccessDenied {
  private final RecordAuditUseCase recorder;
  private final IClock clock;

  public RecordAccessDeniedUseCase(RecordAuditUseCase recorder, IClock clock) {
    this.recorder = recorder;
    this.clock = clock;
  }

  @Override
  public void accessDenied(Principal caller, String resource) {
    recorder.recordLocal("AUDIT_ACCESS_DENIED", caller.subject().toString(), resource, clock.now());
  }
}
