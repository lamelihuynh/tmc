package vn.tmc.reporting.domain;

import java.time.LocalDate;
import java.util.List;

/**
 * Attendance of one factory over a period, one row per business day, including days without scans
 * (FR-24, partial). The events carry no group, shift or roster, so the report has no group or shift
 * breakdown and no late, early-leave or absent figures.
 */
public record AttendanceReport(
    String factoryCode, LocalDate from, LocalDate to, List<DailyAttendance> days) {

  public AttendanceReport {
    days = List.copyOf(days);
  }
}
