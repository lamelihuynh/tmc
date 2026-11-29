package vn.tmc.reporting.adapter.out.inmem;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.Presence;
import vn.tmc.reporting.domain.ReportPeriod;
import vn.tmc.reporting.domain.ScanRecord;

/**
 * Report aggregates over the scans of {@link InMemoryPresenceRepository}, for the inmem and local
 * profiles; same rules as the JDBC one.
 */
public class InMemoryAttendanceReportQuery implements IAttendanceReportQuery {
  private static final Predicate<ScanRecord> ENTRY = s -> "ENTRY".equals(s.direction());
  private static final Predicate<ScanRecord> EXIT = s -> "EXIT".equals(s.direction());

  private final InMemoryPresenceRepository scans;

  public InMemoryAttendanceReportQuery(InMemoryPresenceRepository scans) {
    this.scans = scans;
  }

  @Override
  public List<String> factories() {
    return scans.snapshot().stream().map(ScanRecord::factoryCode).distinct().sorted().toList();
  }

  @Override
  public List<DailyAttendance> daily(String factoryCode, ReportPeriod period) {
    Map<LocalDate, List<ScanRecord>> byDay =
        scans.snapshot().stream()
            .filter(s -> s.factoryCode().equals(factoryCode) && period.contains(s.scannedAt()))
            .collect(
                Collectors.groupingBy(
                    s -> ReportPeriod.dayOf(s.scannedAt()), TreeMap::new, Collectors.toList()));
    return byDay.entrySet().stream()
        .map(
            day ->
                new DailyAttendance(
                    day.getKey(),
                    day.getValue().stream()
                        .filter(ENTRY)
                        .map(ScanRecord::employeeUuid)
                        .distinct()
                        .count(),
                    day.getValue().stream().filter(ENTRY).count(),
                    day.getValue().stream().filter(EXIT).count()))
        .toList();
  }

  @Override
  public List<HourlyTraffic> hourly(String factoryCode, LocalDate day) {
    var period = ReportPeriod.singleDay(day);
    Map<Integer, List<ScanRecord>> byHour =
        scans.snapshot().stream()
            .filter(s -> s.factoryCode().equals(factoryCode) && period.contains(s.scannedAt()))
            .collect(
                Collectors.groupingBy(
                    s -> ReportPeriod.hourOf(s.scannedAt()), TreeMap::new, Collectors.toList()));
    return byHour.entrySet().stream()
        .map(
            hour ->
                new HourlyTraffic(
                    hour.getKey(),
                    hour.getValue().stream().filter(ENTRY).count(),
                    hour.getValue().stream().filter(EXIT).count()))
        .toList();
  }

  @Override
  public long insideNow(String factoryCode) {
    return scans.byFactory(factoryCode).stream().filter(Presence::isInside).count();
  }
}
