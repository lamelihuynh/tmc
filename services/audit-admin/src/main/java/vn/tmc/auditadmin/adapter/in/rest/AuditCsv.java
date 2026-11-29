package vn.tmc.auditadmin.adapter.in.rest;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import vn.tmc.auditadmin.domain.AuditEntry;

/**
 * FR-27 export format: RFC 4180 CSV with a header row and CRLF line ends. Details are one cell of
 * compact JSON with sorted keys. A cell that a spreadsheet would run as a formula (starting with =,
 * +, -, @, tab or CR) gets a leading apostrophe, so opening the file cannot execute logged input.
 */
final class AuditCsv {
  static final String HEADER = "occurredAt,source,action,actor,target,details";
  private static final String EOL = "\r\n";

  private final ObjectMapper json;

  AuditCsv(ObjectMapper json) {
    this.json = json;
  }

  String write(List<AuditEntry> entries) {
    var out = new StringBuilder(HEADER).append(EOL);
    for (var e : entries) {
      out.append(cell(e.occurredAt() == null ? null : e.occurredAt().toString()))
          .append(',')
          .append(cell(e.source()))
          .append(',')
          .append(cell(e.action()))
          .append(',')
          .append(cell(e.actor()))
          .append(',')
          .append(cell(e.target()))
          .append(',')
          .append(cell(details(e.details())))
          .append(EOL);
    }
    return out.toString();
  }

  static String cell(String value) {
    if (value == null || value.isEmpty()) {
      return "";
    }
    var text = "=+-@\t\r".indexOf(value.charAt(0)) >= 0 ? "'" + value : value;
    if (text.contains("\"") || text.contains(",") || text.contains("\n") || text.contains("\r")) {
      return "\"" + text.replace("\"", "\"\"") + "\"";
    }
    return text;
  }

  private String details(Map<String, String> details) {
    if (details.isEmpty()) {
      return "{}";
    }
    try {
      return json.writeValueAsString(new TreeMap<>(details));
    } catch (JsonProcessingException e) {
      throw new IllegalStateException("audit details are not serializable", e);
    }
  }
}
