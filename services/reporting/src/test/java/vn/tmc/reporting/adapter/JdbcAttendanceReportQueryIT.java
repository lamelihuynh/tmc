package vn.tmc.reporting.adapter;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.testsupport.TmcContainers;
import vn.tmc.reporting.adapter.out.persistence.JdbcAttendanceReportQuery;
import vn.tmc.reporting.adapter.out.persistence.JdbcFraudAlertStore;
import vn.tmc.reporting.adapter.out.persistence.JdbcPresenceRepository;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.application.port.out.IPresenceRepository;
import vn.tmc.reporting.domain.FraudAlert;
import vn.tmc.reporting.domain.ReportPeriod;

/**
 * The report and dashboard queries on PostgreSQL (Flyway V1 to V4): the same contract as the
 * in-memory adapter, so GROUP BY on the Viet Nam day and hour is checked on the real database.
 * Needs Docker: ./gradlew :services:reporting:integrationTest
 */
@Tag("integration")
@Testcontainers
class JdbcAttendanceReportQueryIT extends AttendanceReportQueryContract {
  @Container static final PostgreSQLContainer<?> POSTGRES = TmcContainers.postgres();

  private static JdbcTemplate jdbc;

  @BeforeAll
  static void migrate() {
    var dataSource =
        new DriverManagerDataSource(
            POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    Flyway.configure().dataSource(dataSource).load().migrate();
    jdbc = new JdbcTemplate(dataSource);
  }

  @Override
  IPresenceRepository scans() {
    return new JdbcPresenceRepository(jdbc);
  }

  @Override
  IAttendanceReportQuery reports() {
    return new JdbcAttendanceReportQuery(jdbc);
  }

  @Test
  void should_count_the_fraud_alerts_involving_a_factory_within_the_period() {
    var store = new JdbcFraudAlertStore(jdbc);
    var here = "A" + UUID.randomUUID().toString().substring(0, 8);
    var there = "B" + UUID.randomUUID().toString().substring(0, 8);
    var period = ReportPeriod.singleDay(LocalDate.parse("2026-11-10"));
    for (var at :
        new String[] {
          "2026-11-09T16:59:59Z", // the 9th in Viet Nam: outside
          "2026-11-09T17:00:00Z", // first instant of the 10th
          "2026-11-10T16:59:59Z", // last second of the 10th
          "2026-11-10T17:00:00Z" // the 11th: outside
        }) {
      store.record(
          new FraudAlert(
              Ids.uuidV7(),
              UUID.randomUUID(),
              here,
              there,
              "IMPOSSIBLE_TRAVEL",
              "it",
              Instant.parse(at)));
    }

    assertThat(store.countInvolving(here, period.start(), period.endExclusive())).isEqualTo(2);
    // the earlier pass of the pair counts for its factory too
    assertThat(store.countInvolving(there, period.start(), period.endExclusive())).isEqualTo(2);
    assertThat(store.countInvolving("NONE", period.start(), period.endExclusive())).isZero();
  }
}
