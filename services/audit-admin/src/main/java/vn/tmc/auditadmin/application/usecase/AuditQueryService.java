package vn.tmc.auditadmin.application.usecase;

import java.util.List;
import vn.tmc.auditadmin.application.port.in.IAuditQuery;
import vn.tmc.auditadmin.application.port.out.IAuditStore;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.auditadmin.domain.AuditFilter;
import vn.tmc.auditadmin.domain.AuditHashChain;
import vn.tmc.platform.kernel.IClock;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Rbac;
import vn.tmc.platform.security.Role;

public class AuditQueryService implements IAuditQuery {
  private final IAuditStore store;
  private final RecordAuditUseCase recorder;
  private final IClock clock;

  public AuditQueryService(IAuditStore store, RecordAuditUseCase recorder, IClock clock) {
    this.store = store;
    this.recorder = recorder;
    this.clock = clock;
  }

  @Override
  public List<AuditEntry> search(Principal caller, AuditFilter filter) {
    return read(caller, filter, SEARCH_LIMIT, "AUDIT_QUERIED");
  }

  @Override
  public List<AuditEntry> export(Principal caller, AuditFilter filter) {
    return read(caller, filter, EXPORT_LIMIT, "AUDIT_EXPORTED");
  }

  private List<AuditEntry> read(Principal caller, AuditFilter filter, int limit, String action) {
    Rbac.requireRole(caller, Role.SYSTEM_ADMIN);
    var result =
        store.search(
            filter.from(), filter.to(), filter.action(), filter.actor(), filter.target(), limit);
    recorder.recordLocal(action, caller.subject().toString(), filter.summary(), clock.now());
    return result;
  }

  @Override
  public AuditHashChain.Verification verifyChain(Principal caller) {
    Rbac.requireRole(caller, Role.SYSTEM_ADMIN);
    var result = store.verifyChain();
    recorder.recordLocal(
        "AUDIT_CHAIN_VERIFIED",
        caller.subject().toString(),
        result.valid() ? "valid:" + result.checked() : "broken-at:" + result.brokenAt(),
        clock.now());
    return result;
  }
}
