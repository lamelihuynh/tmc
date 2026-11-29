package vn.tmc.hrintegration.adapter;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.YearMonth;
import java.util.UUID;
import org.hamcrest.Matchers;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import vn.tmc.hrintegration.application.port.out.ISyncLogRepository;
import vn.tmc.hrintegration.bootstrap.HrIntegrationApplication;
import vn.tmc.hrintegration.domain.PayrollLine;
import vn.tmc.hrintegration.domain.SyncRecord;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.security.DataScope;
import vn.tmc.platform.security.Role;
import vn.tmc.platform.security.jwt.TestJwtKeys;
import vn.tmc.platform.security.jwt.TestTokens;

/** D-13: hr-integration identifies callers by the identity JWT; dev headers only where enabled. */
@SpringBootTest(classes = HrIntegrationApplication.class)
@AutoConfigureMockMvc
@ActiveProfiles("inmem")
class BearerTokenApiTest {
  @Autowired MockMvc mvc;
  @Autowired ISyncLogRepository log;

  @DynamicPropertySource
  static void jwt(DynamicPropertyRegistry registry) {
    registry.add("tmc.security.jwks-json", TestJwtKeys::trustedJwksJson);
    registry.add("tmc.security.allow-dev-headers", () -> "false");
    registry.add("tmc.hr.reconcile-enabled", () -> "false");
  }

  private static String token(Role role) {
    return TestTokens.bearer(TestTokens.valid(UUID.randomUUID(), role));
  }

  private UUID logged(SyncStatus status) {
    var id = Ids.uuidV7();
    var scannedAt = Instant.parse("2026-11-27T01:00:00Z");
    log.save(
        new SyncRecord(
            id,
            status,
            1,
            status == SyncStatus.SYNCED ? null : "no answer from HR/Payroll",
            Instant.now(),
            1,
            id,
            YearMonth.of(2026, 11),
            new PayrollLine(UUID.randomUUID(), "BD", "ENTRY", scannedAt, null),
            null));
    return id;
  }

  @Test
  void should_answer_hr_staff_and_system_admin_tokens_and_refuse_other_roles() throws Exception {
    for (var role : new Role[] {Role.SYSTEM_ADMIN, Role.HR_STAFF}) {
      mvc.perform(
              get("/admin/v1/hr-sync")
                  .param("status", "UNKNOWN")
                  .header("Authorization", token(role)))
          .andExpect(status().isOk());
    }
    for (var role : new Role[] {Role.PRODUCTION_SUPERVISOR, Role.EMPLOYEE, Role.EXECUTIVE}) {
      mvc.perform(
              get("/admin/v1/hr-sync")
                  .param("status", "UNKNOWN")
                  .header("Authorization", token(role)))
          .andExpect(status().isForbidden())
          .andExpect(jsonPath("$.error").value("FORBIDDEN"));
    }
  }

  @Test
  void should_answer_401_without_a_valid_token_or_with_dev_headers_off() throws Exception {
    var admin = TestTokens.principal(UUID.randomUUID(), DataScope.all(), Role.SYSTEM_ADMIN);

    mvc.perform(get("/admin/v1/hr-sync").param("status", "UNKNOWN"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error").value("UNAUTHENTICATED"));
    mvc.perform(
            get("/admin/v1/hr-sync")
                .param("status", "UNKNOWN")
                .header("Authorization", TestTokens.bearer(TestTokens.expired(admin))))
        .andExpect(status().isUnauthorized());
    mvc.perform(
            get("/admin/v1/hr-sync")
                .param("status", "UNKNOWN")
                .header("X-Subject", UUID.randomUUID().toString())
                .header("X-Roles", "SYSTEM_ADMIN"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void should_show_the_payroll_deadline_to_hr_staff_only_among_business_roles() throws Exception {
    mvc.perform(get("/admin/v1/hr-sync/deadline").header("Authorization", token(Role.HR_STAFF)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.period").value(Matchers.matchesPattern("\\d{4}-\\d{2}")))
        .andExpect(jsonPath("$.deadline").value(Matchers.endsWith("T05:00:00Z")))
        .andExpect(
            jsonPath("$.level").value(Matchers.in(new String[] {"OK", "WARNING", "OVERDUE"})))
        .andExpect(jsonPath("$.outstanding.UNKNOWN").isNumber())
        .andExpect(jsonPath("$.outstanding.SYNCED").doesNotExist())
        .andExpect(jsonPath("$.outstandingTotal").isNumber());
    mvc.perform(
            get("/admin/v1/hr-sync/deadline")
                .header("Authorization", token(Role.PRODUCTION_SUPERVISOR)))
        .andExpect(status().isForbidden());
    mvc.perform(get("/admin/v1/hr-sync/deadline")).andExpect(status().isUnauthorized());
  }

  @Test
  void should_let_hr_staff_resend_an_unknown_row() throws Exception {
    var id = logged(SyncStatus.UNKNOWN); // the simulated HR never got it: lookup says NOT_FOUND

    mvc.perform(
            post("/admin/v1/hr-sync/{id}/retry", id).header("Authorization", token(Role.HR_STAFF)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.eventId").value(id.toString()))
        .andExpect(jsonPath("$.status").value("SYNCED"))
        .andExpect(jsonPath("$.attempts").value(2));
  }

  @Test
  void should_refuse_a_resend_to_other_roles_and_without_a_token() throws Exception {
    var id = logged(SyncStatus.FAILED);

    mvc.perform(
            post("/admin/v1/hr-sync/{id}/retry", id)
                .header("Authorization", token(Role.PRODUCTION_SUPERVISOR)))
        .andExpect(status().isForbidden());
    mvc.perform(post("/admin/v1/hr-sync/{id}/retry", id))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error").value("UNAUTHENTICATED"));
  }

  @Test
  void should_answer_404_for_an_unknown_event_and_409_for_a_synced_row() throws Exception {
    mvc.perform(
            post("/admin/v1/hr-sync/{id}/retry", UUID.randomUUID())
                .header("Authorization", token(Role.SYSTEM_ADMIN)))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.error").value("SYNC_RECORD_NOT_FOUND"));
    mvc.perform(
            post("/admin/v1/hr-sync/{id}/retry", logged(SyncStatus.SYNCED))
                .header("Authorization", token(Role.HR_STAFF)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error").value("RESEND_NOT_ALLOWED"))
        .andExpect(jsonPath("$.status").value("SYNCED"));
  }
}
