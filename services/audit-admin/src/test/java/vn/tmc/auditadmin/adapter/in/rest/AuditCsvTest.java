package vn.tmc.auditadmin.adapter.in.rest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import vn.tmc.auditadmin.domain.AuditEntry;

class AuditCsvTest {
  private final AuditCsv csv = new AuditCsv(new ObjectMapper());

  @Test
  void should_write_a_header_and_one_row_per_entry_with_compact_sorted_details() {
    var entry =
        new AuditEntry(
            UUID.randomUUID(),
            Instant.parse("2026-11-20T01:02:03.456Z"),
            "gate-station",
            "MANUAL_OPEN_REQUESTED",
            "actor-1",
            "gate:G1",
            Map.of("reasonCode", "R1", "gateId", "G1"));

    assertThat(csv.write(List.of(entry)))
        .isEqualTo(
            "occurredAt,source,action,actor,target,details\r\n"
                + "2026-11-20T01:02:03.456Z,gate-station,MANUAL_OPEN_REQUESTED,actor-1,gate:G1,"
                + "\"{\"\"gateId\"\":\"\"G1\"\",\"\"reasonCode\"\":\"\"R1\"\"}\"\r\n");
  }

  @Test
  void should_write_only_the_header_for_no_entries() {
    assertThat(csv.write(List.of())).isEqualTo("occurredAt,source,action,actor,target,details\r\n");
  }

  @Test
  void should_quote_cells_with_quotes_commas_or_line_breaks() {
    assertThat(AuditCsv.cell("plain")).isEqualTo("plain");
    assertThat(AuditCsv.cell("a,b")).isEqualTo("\"a,b\"");
    assertThat(AuditCsv.cell("say \"hi\"")).isEqualTo("\"say \"\"hi\"\"\"");
    assertThat(AuditCsv.cell("line1\nline2")).isEqualTo("\"line1\nline2\"");
    assertThat(AuditCsv.cell("line1\r\nline2")).isEqualTo("\"line1\r\nline2\"");
    assertThat(AuditCsv.cell(null)).isEmpty();
    assertThat(AuditCsv.cell("")).isEmpty();
  }

  @Test
  void should_keep_spreadsheets_from_running_logged_text_as_a_formula() {
    assertThat(AuditCsv.cell("=1+1")).isEqualTo("'=1+1");
    assertThat(AuditCsv.cell("+cmd")).isEqualTo("'+cmd");
    assertThat(AuditCsv.cell("-2")).isEqualTo("'-2");
    assertThat(AuditCsv.cell("@SUM(A1)")).isEqualTo("'@SUM(A1)");
    assertThat(AuditCsv.cell("=HYPERLINK(\"x\",\"y\")"))
        .isEqualTo("\"'=HYPERLINK(\"\"x\"\",\"\"y\"\")\"");
  }
}
