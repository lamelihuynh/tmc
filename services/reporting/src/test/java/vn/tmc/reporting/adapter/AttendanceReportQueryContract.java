package vn.tmc.reporting.adapter;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.application.port.out.IPresenceRepository;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.ReportPeriod;
import vn.tmc.reporting.domain.ScanRecord;

/**
 * The rules every IAttendanceReportQuery adapter must follow, run against the in-memory one (unit
 * test) and the JDBC one on PostgreSQL (integration test), so both give the same numbers. Each test
 * uses its own factory code: the PostgreSQL database is shared by the whole class.
 */
abstract class AttendanceReportQueryContract {
  private static final LocalDate NOV_9 = LocalDate.parse("2026-11-09");
  private static final LocalDate NOV_10 = LocalDate.parse("2026-11-10");
  private static final LocalDate NOV_11 = LocalDate.parse("2026-11-11");

  /** Where the scans are written. */
  abstract IPresenceRepository scans();

  /** The adapter under test, reading what {@link #scans()} wrote. */
  abstract IAttendanceReportQuery reports();

  private final String factory = "F" + UUID.randomUUID().toString().substring(0, 8);

  private UUID scan(String factoryCode, UUID employee, String direction, String scannedAt) {
    var attempt = Ids.uuidV7();
    scans()
        .upsertScan(
            new ScanRecord(attempt, employee, factoryCode, direction, Instant.parse(scannedAt), 5));
    return attempt;
  }

  @Test
  void should_count_distinct_employees_entries_and_exits_per_day_of_one_factory() {
    var an = UUID.randomUUID();
    var binh = UUID.randomUUID();
    var chi = UUID.randomUUID();
    scan(factory, an, "ENTRY", "2026-11-09T00:00:00Z");
    scan(factory, an, "EXIT", "2026-11-09T05:00:00Z");
    scan(factory, an, "ENTRY", "2026-11-09T06:00:00Z"); // back from lunch: same employee
    scan(factory, binh, "ENTRY", "2026-11-09T00:05:00Z");
    scan(factory, chi, "EXIT", "2026-11-09T09:00:00Z"); // an exit alone is not a presence
    scan(factory, binh, "ENTRY", "2026-11-11T00:05:00Z");
    scan(factory + "x", chi, "ENTRY", "2026-11-09T00:10:00Z"); // another factory

    var days = reports().daily(factory, new ReportPeriod(NOV_9, NOV_11));

    // 10 November has no scan and is left out; the use case fills it in
    assertThat(days)
        .containsExactly(new DailyAttendance(NOV_9, 2, 3, 2), new DailyAttendance(NOV_11, 1, 1, 0));
    assertThat(reports().factories()).contains(factory, factory + "x");
  }

  @Test
  void should_start_the_day_at_midnight_in_viet_nam_which_is_17_00_utc() {
    var an = UUID.randomUUID();
    var binh = UUID.randomUUID();
    scan(factory, an, "ENTRY", "2026-11-09T16:59:59.999999Z"); // 23:59 on the 9th in Viet Nam
    scan(factory, binh, "ENTRY", "2026-11-09T17:00:00Z"); // 00:00 on the 10th in Viet Nam
    scan(factory, binh, "EXIT", "2026-11-10T16:59:59Z"); // still the 10th
    scan(factory, an, "ENTRY", "2026-11-10T17:00:00Z"); // the 11th

    assertThat(reports().daily(factory, new ReportPeriod(NOV_9, NOV_11)))
        .containsExactly(
            new DailyAttendance(NOV_9, 1, 1, 0),
            new DailyAttendance(NOV_10, 1, 1, 1),
            new DailyAttendance(NOV_11, 1, 1, 0));
    // the period bounds follow the same midnight
    assertThat(reports().daily(factory, ReportPeriod.singleDay(NOV_10)))
        .containsExactly(new DailyAttendance(NOV_10, 1, 1, 1));
  }

  @Test
  void should_count_a_corrected_scan_on_its_corrected_day_and_direction_only() {
    var an = UUID.randomUUID();
    var attempt = scan(factory, an, "ENTRY", "2026-11-09T01:00:00Z");
    assertThat(reports().daily(factory, new ReportPeriod(NOV_9, NOV_10)))
        .containsExactly(new DailyAttendance(NOV_9, 1, 1, 0));

    // HR: that pass was an exit on the 10th
    scans()
        .upsertScan(
            new ScanRecord(attempt, an, factory, "EXIT", Instant.parse("2026-11-10T01:00:00Z"), 6));

    assertThat(reports().daily(factory, new ReportPeriod(NOV_9, NOV_10)))
        .containsExactly(new DailyAttendance(NOV_10, 0, 0, 1));
  }

  @Test
  void should_bucket_the_traffic_of_a_day_by_local_hour() {
    var an = UUID.randomUUID();
    scan(factory, an, "ENTRY", "2026-11-09T17:00:00Z"); // 00:00 on the 10th
    scan(factory, an, "EXIT", "2026-11-09T17:59:00Z"); // 00:59
    scan(factory, an, "ENTRY", "2026-11-09T23:30:00Z"); // 06:30
    scan(factory, UUID.randomUUID(), "ENTRY", "2026-11-09T23:45:00Z"); // 06:45
    scan(factory, an, "EXIT", "2026-11-10T16:59:00Z"); // 23:59
    scan(factory, an, "ENTRY", "2026-11-09T16:30:00Z"); // 23:30 on the 9th: another day

    assertThat(reports().hourly(factory, NOV_10))
        .containsExactly(
            new HourlyTraffic(0, 1, 1), new HourlyTraffic(6, 2, 0), new HourlyTraffic(23, 0, 1));
  }

  @Test
  void should_count_inside_the_employees_whose_latest_scan_is_an_entry() {
    var an = UUID.randomUUID();
    var binh = UUID.randomUUID();
    var chi = UUID.randomUUID();
    scan(factory, an, "ENTRY", "2026-11-09T00:00:00Z");
    scan(factory, binh, "ENTRY", "2026-11-09T00:05:00Z");
    scan(factory, binh, "EXIT", "2026-11-09T09:00:00Z");
    scan(factory, chi, "EXIT", "2026-11-08T09:00:00Z");
    scan(factory, chi, "ENTRY", "2026-11-09T00:10:00Z");
    scan(factory + "x", binh, "ENTRY", "2026-11-09T10:00:00Z"); // another factory

    assertThat(reports().insideNow(factory)).isEqualTo(2);
    assertThat(reports().insideNow(factory + "none")).isZero();
  }
}
