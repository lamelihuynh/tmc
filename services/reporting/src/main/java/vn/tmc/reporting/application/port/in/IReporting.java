package vn.tmc.reporting.application.port.in;

import java.time.LocalDate;
import java.util.List;
import vn.tmc.platform.security.Principal;
import vn.tmc.reporting.domain.AttendanceReport;
import vn.tmc.reporting.domain.Dashboard;
import vn.tmc.reporting.domain.FraudAlert;
import vn.tmc.reporting.domain.Presence;

/**
 * Read only (ISP): this interface has no way to change attendance (AC-03, AC-05). Every method
 * checks the caller's role and factory scope (NFR-01). Executives get aggregates only: the methods
 * that return employee identifiers refuse them (UC-10 1.3).
 */
public interface IReporting {

  /** Who is inside a factory now. Supervisors and HR, within their factory scope. */
  List<Presence> whoIsInside(Principal caller, String factoryCode);

  /**
   * Fraud alerts (ADR-12 R4) that involve a factory, newest first. Supervisors and HR, within their
   * factory scope.
   */
  List<FraudAlert> fraudAlerts(Principal caller, String factoryCode);

  /**
   * Attendance of one factory per business day (FR-24, partial). Supervisors and HR, within their
   * factory scope. Factory and period only: the events carry no group or shift.
   *
   * @throws vn.tmc.reporting.domain.InvalidReportRequestException bad period or factory code
   */
  AttendanceReport attendanceReport(
      Principal caller, String factoryCode, LocalDate from, LocalDate to);

  /**
   * The same report for a file export (FR-28); the export is recorded through IReportExportLog.
   * Same roles and scope as {@link #attendanceReport}.
   */
  AttendanceReport exportAttendanceReport(
      Principal caller, String factoryCode, LocalDate from, LocalDate to);

  /**
   * Aggregates per factory for today, and fraud alert counts for the period (FR-25). Executives and
   * HR; only the factories in the caller's scope that have scans. No employee identifiers. With
   * both dates null the alert count covers the last seven days.
   */
  Dashboard dashboard(Principal caller, LocalDate from, LocalDate to);
}
