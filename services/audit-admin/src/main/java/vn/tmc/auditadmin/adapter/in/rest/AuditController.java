package vn.tmc.auditadmin.adapter.in.rest;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import vn.tmc.auditadmin.application.port.in.IAuditQuery;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.auditadmin.domain.AuditFilter;
import vn.tmc.auditadmin.domain.AuditHashChain;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.PrincipalResolver;

/**
 * Read only on purpose: there is no POST, PUT, PATCH or DELETE for audit data (UC-11 exception
 * 5.1). Refusals are mapped and audited by {@link AuditApiErrors}.
 */
@RestController
public class AuditController {
  /**
   * Request attribute holding the resolved caller, so a refusal can be audited with its subject.
   */
  static final String CALLER = AuditController.class.getName() + ".caller";

  static final MediaType TEXT_CSV = new MediaType("text", "csv", StandardCharsets.UTF_8);

  private final IAuditQuery query;
  private final PrincipalResolver principals;
  private final AuditCsv csv;

  public AuditController(IAuditQuery query, PrincipalResolver principals, ObjectMapper json) {
    this.query = query;
    this.principals = principals;
    this.csv = new AuditCsv(json);
  }

  @GetMapping("/admin/v1/audit")
  public List<AuditEntry> search(
      HttpServletRequest http,
      @RequestParam(required = false) Instant from,
      @RequestParam(required = false) Instant to,
      @RequestParam(required = false) String action,
      @RequestParam(required = false) String actor,
      @RequestParam(required = false) String target) {
    return query.search(caller(http), new AuditFilter(from, to, action, actor, target));
  }

  /** FR-27: the same filter as the search, as a CSV download of at most 5000 entries. */
  @GetMapping("/admin/v1/audit/export")
  public ResponseEntity<String> export(
      HttpServletRequest http,
      @RequestParam(required = false) Instant from,
      @RequestParam(required = false) Instant to,
      @RequestParam(required = false) String action,
      @RequestParam(required = false) String actor,
      @RequestParam(required = false) String target) {
    var entries = query.export(caller(http), new AuditFilter(from, to, action, actor, target));
    return ResponseEntity.ok()
        .contentType(TEXT_CSV)
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename("audit-export.csv").build().toString())
        .body(csv.write(entries));
  }

  /** AC-05: is the stored log still intact? */
  @GetMapping("/admin/v1/audit/verification")
  public AuditHashChain.Verification verify(HttpServletRequest http) {
    return query.verifyChain(caller(http));
  }

  private Principal caller(HttpServletRequest http) {
    var caller = principals.resolve(http::getHeader);
    if (caller == null) {
      throw new Unauthenticated();
    }
    http.setAttribute(CALLER, caller);
    return caller;
  }

  /** No caller: no token, a bad or expired token, or dev headers where they are off. */
  static final class Unauthenticated extends RuntimeException {
    Unauthenticated() {
      super("unauthenticated");
    }
  }
}
