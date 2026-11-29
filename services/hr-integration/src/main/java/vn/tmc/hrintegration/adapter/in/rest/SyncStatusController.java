package vn.tmc.hrintegration.adapter.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import vn.tmc.hrintegration.application.port.in.ISyncMonitoring;
import vn.tmc.hrintegration.application.port.in.ResendNotAllowedException;
import vn.tmc.hrintegration.application.port.in.SyncRecordNotFoundException;
import vn.tmc.hrintegration.domain.PayrollDeadline;
import vn.tmc.hrintegration.domain.SyncRecord;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.PrincipalResolver;

/** UC-09 / FR-30 for HR Staff and System Administrator (docs/api/central.openapi.yaml). */
@RestController
public class SyncStatusController {
  private static final Logger LOG = LoggerFactory.getLogger(SyncStatusController.class);

  /** Request attribute holding the resolved caller, so a 403 can be logged with its subject. */
  private static final String CALLER = SyncStatusController.class.getName() + ".caller";

  private final ISyncMonitoring monitoring;
  private final PrincipalResolver principals;

  public SyncStatusController(ISyncMonitoring monitoring, PrincipalResolver principals) {
    this.monitoring = monitoring;
    this.principals = principals;
  }

  @GetMapping("/admin/v1/hr-sync")
  public List<SyncRecord> byStatus(HttpServletRequest http, @RequestParam SyncStatus status) {
    return monitoring.byStatus(requireCaller(http), status);
  }

  @GetMapping("/admin/v1/hr-sync/deadline")
  public PayrollDeadline deadline(HttpServletRequest http) {
    return monitoring.deadline(requireCaller(http));
  }

  @PostMapping("/admin/v1/hr-sync/{eventId}/retry")
  public SyncRecord retry(HttpServletRequest http, @PathVariable UUID eventId) {
    return monitoring.resend(requireCaller(http), eventId);
  }

  private Principal requireCaller(HttpServletRequest http) {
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

  /** Refusals are logged with the path (and the caller for 403), never with the request body. */
  @RestControllerAdvice
  static class Errors {
    @ExceptionHandler(Unauthenticated.class)
    ResponseEntity<Map<String, String>> unauthenticated(
        Unauthenticated e, HttpServletRequest http) {
      LOG.warn(
          "HR sync API refused an unauthenticated call: {} {}",
          http.getMethod(),
          http.getRequestURI());
      return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
          .header("WWW-Authenticate", "Bearer")
          .body(Map.of("error", "UNAUTHENTICATED"));
    }

    @ExceptionHandler(AccessDeniedException.class)
    ResponseEntity<Map<String, String>> forbidden(
        AccessDeniedException e, HttpServletRequest http) {
      var caller = http.getAttribute(CALLER) instanceof Principal p ? p.subject() : null;
      LOG.warn(
          "HR sync API refused caller {} with roles not permitted: {} {}",
          caller,
          http.getMethod(),
          http.getRequestURI());
      return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "FORBIDDEN"));
    }

    @ExceptionHandler(SyncRecordNotFoundException.class)
    ResponseEntity<Map<String, String>> notFound(SyncRecordNotFoundException e) {
      return ResponseEntity.status(HttpStatus.NOT_FOUND)
          .body(Map.of("error", "SYNC_RECORD_NOT_FOUND"));
    }

    @ExceptionHandler(ResendNotAllowedException.class)
    ResponseEntity<Map<String, String>> conflict(ResendNotAllowedException e) {
      return ResponseEntity.status(HttpStatus.CONFLICT)
          .body(Map.of("error", "RESEND_NOT_ALLOWED", "status", e.status().name()));
    }
  }
}
