package vn.tmc.reporting.domain;

import java.time.LocalDate;

/**
 * Attendance of one factory on one business day (FR-24), counted from the stored version of each
 * scan, so a correction moves a scan to its corrected day and direction.
 *
 * @param employeesPresent distinct employees with at least one ENTRY that day
 * @param entries ENTRY scans that day
 * @param exits EXIT scans that day
 */
public record DailyAttendance(LocalDate date, long employeesPresent, long entries, long exits) {

  public static DailyAttendance empty(LocalDate date) {
    return new DailyAttendance(date, 0, 0, 0);
  }
}
