package vn.tmc.reporting.adapter.in.rest;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.PrincipalResolver;
import vn.tmc.reporting.application.port.in.IReporting;
import vn.tmc.reporting.domain.AttendanceReport;
import vn.tmc.reporting.domain.Dashboard;
import vn.tmc.reporting.domain.FraudAlert;
import vn.tmc.reporting.domain.InvalidReportRequestException;
import vn.tmc.reporting.domain.Presence;

@RestController
public class ReportingController {
  /** Request attribute holding the verified caller, so a refusal can be logged with its subject. */
  static final String CALLER = ReportingController.class.getName() + ".caller";

  static final MediaType TEXT_CSV = new MediaType("text", "csv", StandardCharsets.UTF_8);
  static final String CSV_HEADER = "date,factory,employees_present,entries,exits";

  private final IReporting reporting;
  private final PrincipalResolver principals;

  public ReportingController(IReporting reporting, PrincipalResolver principals) {
    this.reporting = reporting;
    this.principals = principals;
  }

  @GetMapping("/supervision/v1/presence")
  public List<Presence> presence(HttpServletRequest http, @RequestParam String factory) {
    return reporting.whoIsInside(caller(http), factory);
  }

  /** ADR-12 R4 alerts involving a factory, for HR review (UC-09). */
  @GetMapping("/supervision/v1/alerts")
  public List<FraudAlert> alerts(HttpServletRequest http, @RequestParam String factory) {
    return reporting.fraudAlerts(caller(http), factory);
  }

  /** FR-24 (partial): one row per day of a factory. {@code from} and {@code to} are ISO dates. */
  @GetMapping("/reports/v1/attendance")
  public AttendanceReport attendance(
      HttpServletRequest http,
      @RequestParam String factory,
      @RequestParam String from,
      @RequestParam String to) {
    return reporting.attendanceReport(caller(http), factory, date(from), date(to));
  }

  /** FR-28: the same report as a CSV file. The export is logged by the use case. */
  @GetMapping("/reports/v1/attendance.csv")
  public ResponseEntity<String> attendanceCsv(
      HttpServletRequest http,
      @RequestParam String factory,
      @RequestParam String from,
      @RequestParam String to) {
    var report = reporting.exportAttendanceReport(caller(http), factory, date(from), date(to));
    var fileName =
        "attendance-" + report.factoryCode() + "-" + report.from() + "_" + report.to() + ".csv";
    return ResponseEntity.ok()
        .contentType(TEXT_CSV)
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename(fileName).build().toString())
        .header(HttpHeaders.CACHE_CONTROL, "no-store")
        .body(csv(report));
  }

  /**
   * FR-25: aggregates per factory. Without {@code from} and {@code to} the alert count covers the
   * last seven days.
   */
  @GetMapping("/reports/v1/dashboard")
  public Dashboard dashboard(
      HttpServletRequest http,
      @RequestParam(required = false) String from,
      @RequestParam(required = false) String to) {
    var caller = caller(http);
    if (from == null && to == null) {
      return reporting.dashboard(caller, null, null);
    }
    return reporting.dashboard(caller, date(from), date(to));
  }

  private Principal caller(HttpServletRequest http) {
    var caller = principals.resolve(http::getHeader);
    if (caller == null) {
      throw new Unauthenticated();
    }
    http.setAttribute(CALLER, caller);
    return caller;
  }

  private static LocalDate date(String value) {
    if (value == null) {
      throw new InvalidReportRequestException("from and to are required");
    }
    try {
      return LocalDate.parse(value);
    } catch (DateTimeParseException e) {
      throw new InvalidReportRequestException("dates must be ISO dates (yyyy-MM-dd)");
    }
  }

  /** The cells are dates, numbers and a factory code the use case has validated: no quoting. */
  static String csv(AttendanceReport report) {
    var out = new StringBuilder(CSV_HEADER).append("\r\n");
    for (var day : report.days()) {
      out.append(day.date())
          .append(',')
          .append(report.factoryCode())
          .append(',')
          .append(day.employeesPresent())
          .append(',')
          .append(day.entries())
          .append(',')
          .append(day.exits())
          .append("\r\n");
    }
    return out.toString();
  }

  /** No caller: no token, a bad or expired token, or dev headers where they are off. */
  static final class Unauthenticated extends RuntimeException {
    Unauthenticated() {
      super("unauthenticated");
    }
  }

  /** Refused callers are logged (NFR-01): who, where and why, never the token. */
  @RestControllerAdvice
  static class Errors {
    private static final Logger LOG = LoggerFactory.getLogger(ReportingController.class);

    @ExceptionHandler(Unauthenticated.class)
    ResponseEntity<Map<String, String>> unauthenticated(
        Unauthenticated e, HttpServletRequest http) {
      LOG.warn("ACCESS_REFUSED status=401 path={}", singleLine(http.getRequestURI()));
      return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
          .header("WWW-Authenticate", "Bearer")
          .body(Map.of("error", "UNAUTHENTICATED"));
    }

    @ExceptionHandler(AccessDeniedException.class)
    ResponseEntity<Map<String, String>> forbidden(
        AccessDeniedException e, HttpServletRequest http) {
      var caller = http.getAttribute(CALLER) instanceof Principal p ? p.subject() : null;
      LOG.warn(
          "ACCESS_REFUSED status=403 subject={} path={} reason={}",
          caller,
          singleLine(http.getRequestURI()),
          singleLine(e.getMessage()));
      return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "FORBIDDEN"));
    }

    @ExceptionHandler(InvalidReportRequestException.class)
    ResponseEntity<Map<String, String>> invalid(InvalidReportRequestException e) {
      return ResponseEntity.badRequest()
          .body(Map.of("error", "INVALID_REQUEST", "message", e.getMessage()));
    }

    /** Request values end up in the log line: keep them from starting a forged one. */
    private static String singleLine(String value) {
      return value == null ? "" : value.replaceAll("[\\r\\n\\t]", "_");
    }
  }
}
