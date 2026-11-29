package vn.tmc.reporting.domain;

import java.time.LocalDate;
import java.util.List;

/**
 * Executive dashboard (FR-25): per-factory aggregates for {@code today} and the alert count for
 * {@code from}..{@code to}. Attendance rate and lateness need a roster and shift times, which the
 * events do not carry, so they are not part of it.
 */
public record Dashboard(
    LocalDate today, LocalDate from, LocalDate to, List<FactoryDashboard> factories) {

  public Dashboard {
    factories = List.copyOf(factories);
  }
}
