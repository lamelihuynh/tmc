package vn.tmc.reporting;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.DataScope;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Role;
import vn.tmc.reporting.adapter.out.inmem.InMemoryAttendanceReportQuery;
import vn.tmc.reporting.adapter.out.inmem.InMemoryFraudAlertStore;
import vn.tmc.reporting.adapter.out.inmem.InMemoryPresenceRepository;
import vn.tmc.reporting.application.usecase.ReportingQueryService;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.FraudAlert;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.InvalidReportRequestException;
import vn.tmc.reporting.domain.ScanRecord;

/** FR-24, FR-25, FR-28 and the role matrix of the reporting API (NFR-01, UC-10 1.3). */
class ReportsAndDashboardTest {
  private static final LocalDate NOV_9 = LocalDate.parse("2026-11-09");
  private static final LocalDate NOV_10 = LocalDate.parse("2026-11-10");
  private static final LocalDate NOV_11 = LocalDate.parse("2026-11-11");

  private final InMemoryPresenceRepository scans = new InMemoryPresenceRepository();
  private final InMemoryFraudAlertStore alerts = new InMemoryFraudAlertStore();
  private final List<String> exports = new ArrayList<>();

  /** 00:30 on 10 November in Viet Nam, still 9 November in UTC. */
  private Instant now = Instant.parse("2026-11-09T17:30:00Z");

  private final ReportingQueryService reporting =
      new ReportingQueryService(
          scans,
          alerts,
          new InMemoryAttendanceReportQuery(scans),
          (actor, factory, period, rows) ->
              exports.add(
                  actor + " " + factory + " " + period.from() + " " + period.to() + " " + rows),
          () -> now);

  private static final DataScope BD = new DataScope(Set.of("BD"), Set.of(), Set.of(), false);
  private final Principal bdSupervisor = principal(Role.PRODUCTION_SUPERVISOR, BD);
  private final Principal hr = principal(Role.HR_STAFF, DataScope.all());
  private final Principal executive = principal(Role.EXECUTIVE, DataScope.all());

  private static Principal principal(Role role, DataScope scope) {
    return new Principal(UUID.randomUUID(), Set.of(role), scope);
  }

  private UUID scan(String factory, UUID employee, String direction, String scannedAt) {
    var attempt = Ids.uuidV7();
    scans.upsertScan(
        new ScanRecord(attempt, employee, factory, direction, Instant.parse(scannedAt), 5));
    return attempt;
  }

  private void alert(String factory, String otherFactory, String at) {
    alerts.record(
        new FraudAlert(
            Ids.uuidV7(),
            UUID.randomUUID(),
            factory,
            otherFactory,
            "IMPOSSIBLE_TRAVEL",
            "test",
            Instant.parse(at)));
  }

  @Test
  void should_report_one_row_per_day_including_days_without_scans() {
    var an = UUID.randomUUID();
    scan("BD", an, "ENTRY", "2026-11-09T00:00:00Z");
    scan("BD", an, "EXIT", "2026-11-09T09:00:00Z");
    scan("BD", UUID.randomUUID(), "ENTRY", "2026-11-09T00:05:00Z");
    scan("BD", an, "ENTRY", "2026-11-11T00:00:00Z");
    scan("LA", an, "ENTRY", "2026-11-10T00:00:00Z"); // another factory

    var report = reporting.attendanceReport(bdSupervisor, "BD", NOV_9, NOV_11);

    assertThat(report.factoryCode()).isEqualTo("BD");
    assertThat(report.days())
        .containsExactly(
            new DailyAttendance(NOV_9, 2, 2, 1),
            DailyAttendance.empty(NOV_10),
            new DailyAttendance(NOV_11, 1, 1, 0));
  }

  @Test
  void should_move_a_corrected_scan_to_its_corrected_day_in_the_report() {
    var an = UUID.randomUUID();
    var attempt = scan("BD", an, "ENTRY", "2026-11-09T01:00:00Z");
    // HR correction: the pass happened after midnight Viet Nam time, so on the 10th
    scans.upsertScan(
        new ScanRecord(attempt, an, "BD", "ENTRY", Instant.parse("2026-11-09T17:00:00Z"), 6));

    assertThat(reporting.attendanceReport(hr, "BD", NOV_9, NOV_10).days())
        .containsExactly(DailyAttendance.empty(NOV_9), new DailyAttendance(NOV_10, 1, 1, 0));
  }

  @Test
  void should_refuse_an_invalid_period_or_factory_code() {
    assertThatThrownBy(() -> reporting.attendanceReport(hr, "BD", NOV_10, NOV_9))
        .isInstanceOf(InvalidReportRequestException.class);
    assertThatThrownBy(() -> reporting.attendanceReport(hr, "BD", NOV_9, NOV_9.plusDays(62)))
        .isInstanceOf(InvalidReportRequestException.class);
    assertThatThrownBy(() -> reporting.attendanceReport(hr, "=cmd|x", NOV_9, NOV_9))
        .isInstanceOf(InvalidReportRequestException.class);
    assertThatThrownBy(() -> reporting.dashboard(executive, NOV_9, null))
        .isInstanceOf(InvalidReportRequestException.class);
    // 62 days is the longest period
    assertThat(reporting.attendanceReport(hr, "BD", NOV_9, NOV_9.plusDays(61)).days()).hasSize(62);
  }

  @Test
  void should_refuse_per_employee_data_and_reports_to_an_executive() {
    assertThatThrownBy(() -> reporting.whoIsInside(executive, "BD"))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.fraudAlerts(executive, "BD"))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.attendanceReport(executive, "BD", NOV_9, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.exportAttendanceReport(executive, "BD", NOV_9, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    assertThat(exports).isEmpty();
  }

  @Test
  void should_refuse_a_supervisor_outside_the_factory_scope_and_other_roles() {
    var guard = principal(Role.SECURITY_GUARD, DataScope.all());
    var employee = principal(Role.EMPLOYEE, DataScope.all());

    assertThatThrownBy(() -> reporting.attendanceReport(bdSupervisor, "LA", NOV_9, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.exportAttendanceReport(bdSupervisor, "LA", NOV_9, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.fraudAlerts(bdSupervisor, "LA"))
        .isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> reporting.dashboard(bdSupervisor, NOV_9, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    for (var caller : List.of(guard, employee)) {
      assertThatThrownBy(() -> reporting.attendanceReport(caller, "BD", NOV_9, NOV_9))
          .isInstanceOf(AccessDeniedException.class);
      assertThatThrownBy(() -> reporting.dashboard(caller, NOV_9, NOV_9))
          .isInstanceOf(AccessDeniedException.class);
    }
    // an out-of-scope caller is refused before the filter is validated
    assertThatThrownBy(() -> reporting.attendanceReport(bdSupervisor, "LA", NOV_10, NOV_9))
        .isInstanceOf(AccessDeniedException.class);
    assertThat(exports).isEmpty();
  }

  @Test
  void should_record_who_exported_which_factory_and_period() {
    scan("BD", UUID.randomUUID(), "ENTRY", "2026-11-09T00:00:00Z");

    var report = reporting.exportAttendanceReport(bdSupervisor, "BD", NOV_9, NOV_10);

    assertThat(report.days()).hasSize(2);
    assertThat(exports).containsExactly(bdSupervisor.subject() + " BD 2026-11-09 2026-11-10 2");
  }

  @Test
  void should_show_an_executive_todays_aggregates_per_factory_in_viet_nam_time() {
    var an = UUID.randomUUID();
    var binh = UUID.randomUUID();
    scan("BD", an, "ENTRY", "2026-11-09T01:00:00Z"); // yesterday 08:00, never left: inside
    scan("BD", binh, "ENTRY", "2026-11-09T17:05:00Z"); // today 00:05
    scan("BD", binh, "EXIT", "2026-11-09T17:20:00Z"); // today 00:20
    scan("BD", binh, "ENTRY", "2026-11-09T17:25:00Z"); // today 00:25
    scan("LA", an, "EXIT", "2026-11-09T16:59:00Z"); // yesterday 23:59 in LA
    alert("LA", "BD", "2026-11-09T17:10:00Z"); // 10 November
    alert("BD", "LA", "2026-11-08T17:10:00Z"); // 9 November: outside the period
    now = Instant.parse("2026-11-09T17:30:00Z");

    var dashboard = reporting.dashboard(executive, NOV_10, NOV_10);

    assertThat(dashboard.today()).isEqualTo(NOV_10);
    assertThat(dashboard.factories()).extracting("factoryCode").containsExactly("BD", "LA");
    var bd = dashboard.factories().get(0);
    assertThat(bd.employeesPresentToday()).isEqualTo(1);
    assertThat(bd.entriesToday()).isEqualTo(2);
    assertThat(bd.exitsToday()).isEqualTo(1);
    assertThat(bd.insideNow()).isEqualTo(2);
    assertThat(bd.fraudAlertsInPeriod()).isEqualTo(1);
    assertThat(bd.hourlyTraffic()).hasSize(24);
    assertThat(bd.hourlyTraffic().get(0)).isEqualTo(new HourlyTraffic(0, 2, 1));
    assertThat(bd.hourlyTraffic().subList(1, 24))
        .allSatisfy(h -> assertThat(h.entries() + h.exits()).isZero());
    var la = dashboard.factories().get(1);
    assertThat(la.employeesPresentToday()).isZero();
    assertThat(la.insideNow()).isZero();
    assertThat(la.fraudAlertsInPeriod()).isEqualTo(1);
  }

  @Test
  void should_limit_the_dashboard_to_the_factories_in_scope_and_default_to_seven_days() {
    scan("BD", UUID.randomUUID(), "ENTRY", "2026-11-09T17:05:00Z");
    scan("LA", UUID.randomUUID(), "ENTRY", "2026-11-09T17:05:00Z");
    alert("BD", "LA", "2026-11-03T17:00:00Z"); // 4 November 00:00: first day of the default period
    alert("BD", "LA", "2026-11-03T16:59:59Z"); // 3 November: outside

    var dashboard = reporting.dashboard(principal(Role.HR_STAFF, BD), null, null);

    assertThat(dashboard.from()).isEqualTo(LocalDate.parse("2026-11-04"));
    assertThat(dashboard.to()).isEqualTo(NOV_10);
    assertThat(dashboard.factories())
        .singleElement()
        .satisfies(
            f -> {
              assertThat(f.factoryCode()).isEqualTo("BD");
              assertThat(f.fraudAlertsInPeriod()).isEqualTo(1);
            });
  }
}
