package vn.tmc.reporting.application.usecase;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import vn.tmc.platform.kernel.IClock;
import vn.tmc.platform.security.AccessDeniedException;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Rbac;
import vn.tmc.platform.security.Role;
import vn.tmc.reporting.application.port.in.IReporting;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.application.port.out.IFraudAlertStore;
import vn.tmc.reporting.application.port.out.IPresenceRepository;
import vn.tmc.reporting.application.port.out.IReportExportLog;
import vn.tmc.reporting.domain.AttendanceReport;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.Dashboard;
import vn.tmc.reporting.domain.FactoryDashboard;
import vn.tmc.reporting.domain.FraudAlert;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.InvalidReportRequestException;
import vn.tmc.reporting.domain.Presence;
import vn.tmc.reporting.domain.ReportPeriod;

public class ReportingQueryService implements IReporting {
  private static final int ALERT_LIMIT = 200;

  /** Days of alerts on the dashboard when the caller gives no period: the last seven days. */
  private static final int DEFAULT_ALERT_DAYS = 7;

  /** Same width as the factory_code column; also keeps the code safe in a CSV cell or file name. */
  private static final Pattern FACTORY_CODE = Pattern.compile("[A-Za-z0-9_-]{1,16}");

  private final IPresenceRepository presences;
  private final IFraudAlertStore alerts;
  private final IAttendanceReportQuery reports;
  private final IReportExportLog exportLog;
  private final IClock clock;

  public ReportingQueryService(
      IPresenceRepository presences,
      IFraudAlertStore alerts,
      IAttendanceReportQuery reports,
      IReportExportLog exportLog,
      IClock clock) {
    this.presences = presences;
    this.alerts = alerts;
    this.reports = reports;
    this.exportLog = exportLog;
    this.clock = clock;
  }

  @Override
  public List<Presence> whoIsInside(Principal caller, String factoryCode) {
    Rbac.requireRole(caller, Role.PRODUCTION_SUPERVISOR, Role.HR_STAFF);
    Rbac.requireFactory(caller, factoryCode);
    // TODO Team D: a supervisor must only see employees of their own group or shift (needs group in
    // the event)
    return presences.byFactory(factoryCode).stream().filter(Presence::isInside).toList();
  }

  @Override
  public List<FraudAlert> fraudAlerts(Principal caller, String factoryCode) {
    Rbac.requireRole(caller, Role.PRODUCTION_SUPERVISOR, Role.HR_STAFF);
    Rbac.requireFactory(caller, factoryCode);
    return alerts.involving(factoryCode, ALERT_LIMIT);
  }

  @Override
  public AttendanceReport attendanceReport(
      Principal caller, String factoryCode, LocalDate from, LocalDate to) {
    return buildReport(caller, factoryCode, from, to);
  }

  @Override
  public AttendanceReport exportAttendanceReport(
      Principal caller, String factoryCode, LocalDate from, LocalDate to) {
    var report = buildReport(caller, factoryCode, from, to);
    exportLog.exported(
        caller.subject(), factoryCode, new ReportPeriod(from, to), report.days().size());
    return report;
  }

  /** Authorization comes first, so a refused caller learns nothing about the filter. */
  private AttendanceReport buildReport(
      Principal caller, String factoryCode, LocalDate from, LocalDate to) {
    Rbac.requireRole(caller, Role.PRODUCTION_SUPERVISOR, Role.HR_STAFF);
    Rbac.requireFactory(caller, factoryCode);
    if (factoryCode == null || !FACTORY_CODE.matcher(factoryCode).matches()) {
      throw new InvalidReportRequestException("invalid factory code");
    }
    var period = new ReportPeriod(from, to);
    Map<LocalDate, DailyAttendance> withScans =
        reports.daily(factoryCode, period).stream()
            .collect(Collectors.toMap(DailyAttendance::date, Function.identity()));
    var days =
        period.days().stream()
            .map(day -> withScans.getOrDefault(day, DailyAttendance.empty(day)))
            .toList();
    return new AttendanceReport(factoryCode, from, to, days);
  }

  @Override
  public Dashboard dashboard(Principal caller, LocalDate from, LocalDate to) {
    Rbac.requireRole(caller, Role.EXECUTIVE, Role.HR_STAFF);
    if (caller.scope() == null) {
      throw new AccessDeniedException("no data scope");
    }
    var today = ReportPeriod.dayOf(clock.now());
    var period =
        from == null && to == null
            ? new ReportPeriod(today.minusDays(DEFAULT_ALERT_DAYS - 1L), today)
            : new ReportPeriod(from, to);
    var factories =
        reports.factories().stream()
            .filter(caller.scope()::coversFactory)
            .map(factory -> factoryDashboard(factory, today, period))
            .toList();
    return new Dashboard(today, period.from(), period.to(), factories);
  }

  private FactoryDashboard factoryDashboard(String factory, LocalDate today, ReportPeriod period) {
    var day =
        reports.daily(factory, ReportPeriod.singleDay(today)).stream()
            .findFirst()
            .orElse(DailyAttendance.empty(today));
    Map<Integer, HourlyTraffic> withScans =
        reports.hourly(factory, today).stream()
            .collect(Collectors.toMap(HourlyTraffic::hour, Function.identity()));
    var hours =
        IntStream.range(0, 24)
            .mapToObj(hour -> withScans.getOrDefault(hour, HourlyTraffic.empty(hour)))
            .toList();
    return new FactoryDashboard(
        factory,
        day.employeesPresent(),
        day.entries(),
        day.exits(),
        reports.insideNow(factory),
        alerts.countInvolving(factory, period.start(), period.endExclusive()),
        hours);
  }
}
