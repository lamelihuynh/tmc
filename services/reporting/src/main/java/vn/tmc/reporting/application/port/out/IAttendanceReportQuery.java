package vn.tmc.reporting.application.port.out;

import java.time.LocalDate;
import java.util.List;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.ReportPeriod;

/**
 * Driven port: aggregate reads over the stored scans (the latest version of each attempt). Days and
 * hours are local to {@link ReportPeriod#ZONE}. Nothing here returns an employee identifier.
 */
public interface IAttendanceReportQuery {

  /** Factory codes that have at least one scan, in alphabetical order. */
  List<String> factories();

  /** One row per day that has scans, oldest first; days without scans are left out. */
  List<DailyAttendance> daily(String factoryCode, ReportPeriod period);

  /** One row per hour of that day that has scans, earliest first. */
  List<HourlyTraffic> hourly(String factoryCode, LocalDate day);

  /** How many employees have an ENTRY as their latest scan in the factory. */
  long insideNow(String factoryCode);
}
