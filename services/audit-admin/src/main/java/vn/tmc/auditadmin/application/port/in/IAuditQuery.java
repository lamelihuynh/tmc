package vn.tmc.auditadmin.application.port.in;

import java.util.List;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.auditadmin.domain.AuditFilter;
import vn.tmc.auditadmin.domain.AuditHashChain;
import vn.tmc.platform.security.Principal;

/** UC-11. System Administrator only. The act of searching is itself audited (step 6). */
public interface IAuditQuery {
  /** Newest first, at most {@link #SEARCH_LIMIT} entries. Audited as AUDIT_QUERIED. */
  int SEARCH_LIMIT = 500;

  /** Newest first, at most {@link #EXPORT_LIMIT} entries. Audited as AUDIT_EXPORTED. */
  int EXPORT_LIMIT = 5000;

  List<AuditEntry> search(Principal caller, AuditFilter filter);

  /** FR-27: the same filter as {@link #search}, for download, with a larger cap. */
  List<AuditEntry> export(Principal caller, AuditFilter filter);

  /** Recomputes the hash chain of the whole log (AC-05). Also audited. */
  AuditHashChain.Verification verifyChain(Principal caller);
}
