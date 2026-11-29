package vn.tmc.auditadmin.domain;

import java.time.Instant;
import java.util.ArrayList;

/**
 * What a UC-11 search or export asks for. Every field is optional and exact; a blank text field
 * means "any", so an empty form field sent as {@code ?actor=} does not match nothing.
 *
 * @param from inclusive lower bound
 * @param to exclusive upper bound
 */
public record AuditFilter(Instant from, Instant to, String action, String actor, String target) {
  public AuditFilter {
    action = blankToNull(action);
    actor = blankToNull(actor);
    target = blankToNull(target);
  }

  public static AuditFilter any() {
    return new AuditFilter(null, null, null, null, null);
  }

  public static AuditFilter byAction(String action) {
    return new AuditFilter(null, null, action, null, null);
  }

  public static AuditFilter byTarget(String target) {
    return new AuditFilter(null, null, null, null, target);
  }

  /** Recorded as the target of the AUDIT_QUERIED and AUDIT_EXPORTED entries, e.g. "action=X". */
  public String summary() {
    var parts = new ArrayList<String>();
    if (from != null) {
      parts.add("from=" + from);
    }
    if (to != null) {
      parts.add("to=" + to);
    }
    if (action != null) {
      parts.add("action=" + action);
    }
    if (actor != null) {
      parts.add("actor=" + actor);
    }
    if (target != null) {
      parts.add("target=" + target);
    }
    return parts.isEmpty() ? "all" : String.join(";", parts);
  }

  private static String blankToNull(String value) {
    return value == null || value.isBlank() ? null : value;
  }
}
