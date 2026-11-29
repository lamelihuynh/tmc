package vn.tmc.auditadmin.adapter.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import vn.tmc.auditadmin.application.port.in.IRecordAccessDenied;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.Principal;

/**
 * Maps refusals to 401/403 with a fixed body, so the reason never reaches the caller (NFR-01). A
 * refused authenticated caller is audited as AUDIT_ACCESS_DENIED; an unauthenticated request has no
 * trustworthy subject, so it is only logged.
 */
@RestControllerAdvice
class AuditApiErrors {
  private static final Logger log = LoggerFactory.getLogger(AuditApiErrors.class);

  private final IRecordAccessDenied denied;

  AuditApiErrors(IRecordAccessDenied denied) {
    this.denied = denied;
  }

  @ExceptionHandler(AuditController.Unauthenticated.class)
  ResponseEntity<Map<String, String>> unauthenticated(HttpServletRequest http) {
    log.warn("audit API: unauthenticated request to {}", http.getRequestURI());
    return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
        .header("WWW-Authenticate", "Bearer")
        .body(Map.of("error", "UNAUTHENTICATED"));
  }

  @ExceptionHandler(AccessDeniedException.class)
  ResponseEntity<Map<String, String>> forbidden(HttpServletRequest http) {
    var path = http.getRequestURI();
    if (http.getAttribute(AuditController.CALLER) instanceof Principal caller) {
      log.warn("audit API: access denied to {} for subject {}", path, caller.subject());
      try {
        denied.accessDenied(caller, path);
      } catch (RuntimeException e) {
        // the caller still gets the 403; losing the audit entry must be visible to operators
        log.error("audit API: could not record access denied to {}", path, e);
      }
    } else {
      log.warn("audit API: access denied to {}", path);
    }
    return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "FORBIDDEN"));
  }
}
