package vn.tmc.reporting.domain;

import java.util.List;

/**
 * Aggregates of one factory for the executive dashboard (FR-25). Counts only: no employee
 * identifier leaves the read model here (UC-10 1.3).
 *
 * @param employeesPresentToday distinct employees with an ENTRY today
 * @param insideNow employees whose latest scan in the factory is an ENTRY, whenever it happened
 * @param fraudAlertsInPeriod fraud alerts that involve the factory in the requested period
 * @param hourlyTraffic today's entries and exits, always 24 buckets (hour 0 to 23)
 */
public record FactoryDashboard(
    String factoryCode,
    long employeesPresentToday,
    long entriesToday,
    long exitsToday,
    long insideNow,
    long fraudAlertsInPeriod,
    List<HourlyTraffic> hourlyTraffic) {

  public FactoryDashboard {
    hourlyTraffic = List.copyOf(hourlyTraffic);
  }
}
