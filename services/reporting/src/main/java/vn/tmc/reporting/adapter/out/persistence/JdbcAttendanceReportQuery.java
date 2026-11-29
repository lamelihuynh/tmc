package vn.tmc.reporting.adapter.out.persistence;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.domain.DailyAttendance;
import vn.tmc.reporting.domain.HourlyTraffic;
import vn.tmc.reporting.domain.ReportPeriod;

/**
 * Report aggregates over attendance_projection. The table holds one row per attempt, already
 * replaced by its latest correction, so plain GROUP BY counts the corrected scans. The time range
 * is given as instants to use index attendance_projection_factory_time (Flyway V4); the day and
 * hour are computed in the business time zone.
 */
public class JdbcAttendanceReportQuery implements IAttendanceReportQuery {
  private static final String ZONE = ReportPeriod.ZONE.getId();

  private final JdbcTemplate jdbc;

  public JdbcAttendanceReportQuery(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  @Override
  public List<String> factories() {
    return jdbc.queryForList(
        "SELECT DISTINCT factory_code FROM attendance_projection ORDER BY factory_code",
        String.class);
  }

  @Override
  public List<DailyAttendance> daily(String factoryCode, ReportPeriod period) {
    return jdbc.query(
        """
        SELECT day,
               count(DISTINCT employee_uuid) FILTER (WHERE direction = 'ENTRY') AS employees,
               count(*) FILTER (WHERE direction = 'ENTRY') AS entries,
               count(*) FILTER (WHERE direction = 'EXIT') AS exits
        FROM (SELECT (scanned_at AT TIME ZONE ?)::date AS day, employee_uuid, direction
              FROM attendance_projection
              WHERE factory_code = ? AND scanned_at >= ? AND scanned_at < ?) scans
        GROUP BY day
        ORDER BY day
        """,
        (rs, row) ->
            new DailyAttendance(
                rs.getObject("day", LocalDate.class),
                rs.getLong("employees"),
                rs.getLong("entries"),
                rs.getLong("exits")),
        ZONE,
        factoryCode,
        Timestamp.from(period.start()),
        Timestamp.from(period.endExclusive()));
  }

  @Override
  public List<HourlyTraffic> hourly(String factoryCode, LocalDate day) {
    var period = ReportPeriod.singleDay(day);
    return jdbc.query(
        """
        SELECT hour,
               count(*) FILTER (WHERE direction = 'ENTRY') AS entries,
               count(*) FILTER (WHERE direction = 'EXIT') AS exits
        FROM (SELECT extract(hour FROM scanned_at AT TIME ZONE ?)::int AS hour, direction
              FROM attendance_projection
              WHERE factory_code = ? AND scanned_at >= ? AND scanned_at < ?) scans
        GROUP BY hour
        ORDER BY hour
        """,
        (rs, row) ->
            new HourlyTraffic(rs.getInt("hour"), rs.getLong("entries"), rs.getLong("exits")),
        ZONE,
        factoryCode,
        Timestamp.from(period.start()),
        Timestamp.from(period.endExclusive()));
  }

  @Override
  public long insideNow(String factoryCode) {
    Long inside =
        jdbc.queryForObject(
            "SELECT count(*) FROM (SELECT DISTINCT ON (employee_uuid) direction"
                + " FROM attendance_projection WHERE factory_code = ?"
                + " ORDER BY employee_uuid, "
                + JdbcPresenceRepository.LATEST_FIRST
                + ") latest WHERE direction = 'ENTRY'",
            Long.class,
            factoryCode);
    return inside == null ? 0 : inside;
  }
}
