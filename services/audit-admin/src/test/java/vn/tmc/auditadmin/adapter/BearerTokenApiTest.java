package vn.tmc.auditadmin.adapter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import vn.tmc.auditadmin.application.port.out.IAuditStore;
import vn.tmc.auditadmin.bootstrap.AuditAdminApplication;
import vn.tmc.auditadmin.domain.AuditEntry;
import vn.tmc.platform.kernel.Ids;
import vn.tmc.platform.security.DataScope;
import vn.tmc.platform.security.Role;
import vn.tmc.platform.security.jwt.TestJwtKeys;
import vn.tmc.platform.security.jwt.TestTokens;

/** D-13: audit-admin identifies callers by the identity JWT; dev headers only where enabled. */
@SpringBootTest(classes = AuditAdminApplication.class)
@AutoConfigureMockMvc
@ActiveProfiles("inmem")
class BearerTokenApiTest {
  @Autowired MockMvc mvc;
  @Autowired IAuditStore store;

  @DynamicPropertySource
  static void jwt(DynamicPropertyRegistry registry) {
    registry.add("tmc.security.jwks-json", TestJwtKeys::trustedJwksJson);
    registry.add("tmc.security.allow-dev-headers", () -> "false");
  }

  @Test
  void should_let_a_system_admin_token_search_and_verify_the_log() throws Exception {
    var admin = TestTokens.bearer(TestTokens.valid(UUID.randomUUID(), Role.SYSTEM_ADMIN));

    mvc.perform(get("/admin/v1/audit").header("Authorization", admin)).andExpect(status().isOk());
    mvc.perform(get("/admin/v1/audit/verification").header("Authorization", admin))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.valid").value(true));
  }

  @Test
  void should_answer_403_to_a_valid_token_of_another_role() throws Exception {
    var hr = TestTokens.bearer(TestTokens.valid(UUID.randomUUID(), Role.HR_STAFF));

    mvc.perform(get("/admin/v1/audit").header("Authorization", hr))
        .andExpect(status().isForbidden());
  }

  @Test
  void should_let_a_system_admin_token_download_the_filtered_log_as_csv() throws Exception {
    var subject = UUID.randomUUID();
    var admin = TestTokens.bearer(TestTokens.valid(subject, Role.SYSTEM_ADMIN));
    store.append(
        new AuditEntry(
            Ids.uuidV7(),
            Instant.now(),
            "gate-station",
            "MANUAL_OPEN_REQUESTED",
            "a",
            "gate:CSV-1",
            Map.of("note", "a,b")));

    mvc.perform(
            get("/admin/v1/audit/export")
                .param("target", "gate:CSV-1")
                .header("Authorization", admin))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith("text/csv"))
        .andExpect(header().string("Content-Disposition", containsString("attachment")))
        .andExpect(
            content().string(startsWith("occurredAt,source,action,actor,target,details\r\n")))
        .andExpect(content().string(containsString(",gate:CSV-1,\"{\"\"note\"\":\"\"a,b\"\"}\"")));

    assertThat(store.search(null, null, "AUDIT_EXPORTED", subject.toString(), null, 10))
        .singleElement()
        .extracting(AuditEntry::target)
        .isEqualTo("target=gate:CSV-1");
  }

  @Test
  void should_refuse_the_export_to_another_role_and_audit_the_refusal() throws Exception {
    var subject = UUID.randomUUID();
    var hr = TestTokens.bearer(TestTokens.valid(subject, Role.HR_STAFF));

    mvc.perform(get("/admin/v1/audit/export").header("Authorization", hr))
        .andExpect(status().isForbidden())
        .andExpect(content().json("{\"error\":\"FORBIDDEN\"}", true));

    assertThat(store.search(null, null, "AUDIT_ACCESS_DENIED", subject.toString(), null, 10))
        .singleElement()
        .extracting(AuditEntry::target)
        .isEqualTo("/admin/v1/audit/export");
    assertThat(store.search(null, null, "AUDIT_EXPORTED", subject.toString(), null, 10)).isEmpty();
  }

  @Test
  void should_answer_401_to_the_export_without_a_token_and_not_audit_it() throws Exception {
    var before = store.search(null, null, "AUDIT_ACCESS_DENIED", null, null, 1000).size();

    mvc.perform(get("/admin/v1/audit/export")).andExpect(status().isUnauthorized());

    assertThat(store.search(null, null, "AUDIT_ACCESS_DENIED", null, null, 1000)).hasSize(before);
  }

  @Test
  void should_answer_401_without_a_valid_token_or_with_dev_headers_off() throws Exception {
    var admin = TestTokens.principal(UUID.randomUUID(), DataScope.all(), Role.SYSTEM_ADMIN);

    mvc.perform(get("/admin/v1/audit"))
        .andExpect(status().isUnauthorized())
        .andExpect(jsonPath("$.error").value("UNAUTHENTICATED"));
    mvc.perform(
            get("/admin/v1/audit")
                .header("Authorization", TestTokens.bearer(TestTokens.signedByUntrustedKey(admin))))
        .andExpect(status().isUnauthorized());
    mvc.perform(
            get("/admin/v1/audit")
                .header("X-Subject", UUID.randomUUID().toString())
                .header("X-Roles", "SYSTEM_ADMIN"))
        .andExpect(status().isUnauthorized());
  }
}
