package vn.tmc.reporting.adapter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.security.DataScope;
import vn.tmc.platform.security.Principal;
import vn.tmc.platform.security.Role;
import vn.tmc.platform.security.jwt.TestJwtKeys;
import vn.tmc.platform.security.jwt.TestTokens;
import vn.tmc.reporting.application.port.out.IPresenceRepository;
import vn.tmc.reporting.bootstrap.ReportingApplication;
import vn.tmc.reporting.domain.ScanRecord;

/**
 * FR-24, FR-25, FR-28 over HTTP with identity JWTs: who gets 200, 403 and 401 on the report, CSV
 * and dashboard endpoints, and that refusals and exports are logged (NFR-01).
 */
@SpringBootTest(classes = ReportingApplication.class)
@AutoConfigureMockMvc
@ActiveProfiles("inmem")
@ExtendWith(OutputCaptureExtension.class)
class ReportsApiTest {
  @Autowired MockMvc mvc;
  @Autowired IPresenceRepository scans;

  @DynamicPropertySource
  static void jwt(DynamicPropertyRegistry registry) {
    registry.add("tmc.security.jwks-json", TestJwtKeys::trustedJwksJson);
    registry.add("tmc.security.allow-dev-headers", () -> "false");
  }

  /** A factory of its own per test: the in-memory read model is shared by the Spring context. */
  private final String factory = "R" + UUID.randomUUID().toString().substring(0, 8);

  private final Principal supervisor =
      TestTokens.principal(
          UUID.randomUUID(),
          new DataScope(Set.of(factory), Set.of(), Set.of(), false),
          Role.PRODUCTION_SUPERVISOR);
  private final Principal executive =
      TestTokens.principal(UUID.randomUUID(), DataScope.all(), Role.EXECUTIVE);
  private final Principal hr =
      TestTokens.principal(UUID.randomUUID(), DataScope.all(), Role.HR_STAFF);

  private static MockHttpServletRequestBuilder as(
      Principal caller, MockHttpServletRequestBuilder request) {
    return request.header("Authorization", TestTokens.bearer(TestTokens.valid(caller)));
  }

  private MockHttpServletRequestBuilder report(String path, String factoryCode) {
    return get(path)
        .param("factory", factoryCode)
        .param("from", "2026-11-09")
        .param("to", "2026-11-10");
  }

  private UUID scan(String direction, Instant at) {
    var employee = UUID.randomUUID();
    scans.upsertScan(new ScanRecord(Ids.uuidV7(), employee, factory, direction, at, 5));
    return employee;
  }

  @Test
  void should_return_the_daily_attendance_report_to_a_supervisor_of_the_factory() throws Exception {
    scan("ENTRY", Instant.parse("2026-11-09T00:00:00Z"));
    scan("ENTRY", Instant.parse("2026-11-09T17:00:00Z")); // 00:00 on the 10th in Viet Nam
    scan("EXIT", Instant.parse("2026-11-10T10:00:00Z"));

    mvc.perform(as(supervisor, report("/reports/v1/attendance", factory)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.factoryCode").value(factory))
        .andExpect(jsonPath("$.days[*].date").value(contains("2026-11-09", "2026-11-10")))
        .andExpect(jsonPath("$.days[0].employeesPresent").value(1))
        .andExpect(jsonPath("$.days[1].entries").value(1))
        .andExpect(jsonPath("$.days[1].exits").value(1));
    mvc.perform(as(hr, report("/reports/v1/attendance", factory))).andExpect(status().isOk());
  }

  @Test
  void should_answer_403_on_the_report_outside_the_scope_and_log_the_refusal(CapturedOutput log)
      throws Exception {
    mvc.perform(as(supervisor, report("/reports/v1/attendance", "LA")))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.error").value("FORBIDDEN"));
    mvc.perform(as(executive, report("/reports/v1/attendance", factory)))
        .andExpect(status().isForbidden());

    assertThat(log.getOut())
        .contains(
            "ACCESS_REFUSED status=403 subject="
                + supervisor.subject()
                + " path=/reports/v1/attendance")
        .contains(
            "ACCESS_REFUSED status=403 subject="
                + executive.subject()
                + " path=/reports/v1/attendance");
  }

  @Test
  void should_answer_401_without_a_token_and_log_the_path(CapturedOutput log) throws Exception {
    for (var path :
        new String[] {
          "/reports/v1/attendance", "/reports/v1/attendance.csv", "/reports/v1/dashboard"
        }) {
      mvc.perform(report(path, factory))
          .andExpect(status().isUnauthorized())
          .andExpect(jsonPath("$.error").value("UNAUTHENTICATED"));
      assertThat(log.getOut()).contains("ACCESS_REFUSED status=401 path=" + path);
    }
  }

  @Test
  void should_answer_400_for_a_bad_date_or_a_period_that_is_too_long() throws Exception {
    mvc.perform(
            as(
                supervisor,
                get("/reports/v1/attendance")
                    .param("factory", factory)
                    .param("from", "09/11/2026")
                    .param("to", "2026-11-10")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
    mvc.perform(
            as(
                supervisor,
                get("/reports/v1/attendance.csv")
                    .param("factory", factory)
                    .param("from", "2026-01-01")
                    .param("to", "2026-11-10")))
        .andExpect(status().isBadRequest());
  }

  @Test
  void should_export_the_report_as_csv_and_log_the_export(CapturedOutput log) throws Exception {
    scan("ENTRY", Instant.parse("2026-11-09T00:00:00Z"));

    mvc.perform(as(supervisor, report("/reports/v1/attendance.csv", factory)))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith("text/csv"))
        .andExpect(
            header()
                .string(
                    "Content-Disposition",
                    containsString("attendance-" + factory + "-2026-11-09_2026-11-10.csv")))
        .andExpect(
            content()
                .string(
                    "date,factory,employees_present,entries,exits\r\n"
                        + "2026-11-09,"
                        + factory
                        + ",1,1,0\r\n"
                        + "2026-11-10,"
                        + factory
                        + ",0,0,0\r\n"));

    assertThat(log.getOut())
        .contains(
            "REPORT_EXPORTED actor="
                + supervisor.subject()
                + " factory="
                + factory
                + " from=2026-11-09 to=2026-11-10 rows=2");
  }

  @Test
  void should_answer_403_on_the_csv_export_outside_the_scope_without_logging_an_export(
      CapturedOutput log) throws Exception {
    mvc.perform(as(supervisor, report("/reports/v1/attendance.csv", "LA")))
        .andExpect(status().isForbidden());
    mvc.perform(as(executive, report("/reports/v1/attendance.csv", factory)))
        .andExpect(status().isForbidden());

    assertThat(log.getOut()).doesNotContain("REPORT_EXPORTED");
  }

  @Test
  void should_show_the_dashboard_to_an_executive_without_any_employee_identifier()
      throws Exception {
    var employee = scan("ENTRY", Instant.now());
    var mine = "$.factories[?(@.factoryCode=='" + factory + "')]";

    mvc.perform(as(executive, get("/reports/v1/dashboard")))
        .andExpect(status().isOk())
        .andExpect(jsonPath(mine + ".employeesPresentToday").value(contains(1)))
        .andExpect(jsonPath(mine + ".entriesToday").value(contains(1)))
        .andExpect(jsonPath(mine + ".exitsToday").value(contains(0)))
        .andExpect(jsonPath(mine + ".insideNow").value(contains(1)))
        .andExpect(jsonPath(mine + ".fraudAlertsInPeriod").value(contains(0)))
        .andExpect(jsonPath(mine + ".hourlyTraffic[*]").value(hasSize(24)))
        .andExpect(content().string(not(containsString(employee.toString()))))
        .andExpect(content().string(not(containsString("employeeUuid"))));
    mvc.perform(
            as(
                hr,
                get("/reports/v1/dashboard").param("from", "2026-11-01").param("to", "2026-11-30")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.from").value("2026-11-01"));
  }

  @Test
  void should_answer_403_on_the_dashboard_to_a_supervisor() throws Exception {
    mvc.perform(as(supervisor, get("/reports/v1/dashboard"))).andExpect(status().isForbidden());
  }

  @Test
  void should_answer_403_to_an_executive_on_the_per_employee_endpoints() throws Exception {
    mvc.perform(as(executive, get("/supervision/v1/presence").param("factory", factory)))
        .andExpect(status().isForbidden());
    mvc.perform(as(executive, get("/supervision/v1/alerts").param("factory", factory)))
        .andExpect(status().isForbidden());
  }
}
