package vn.tmc.reporting.domain;

/**
 * Gate traffic of one factory in one hour of a business day.
 *
 * @param hour 0 to 23, local time in {@link ReportPeriod#ZONE}
 */
public record HourlyTraffic(int hour, long entries, long exits) {

  public static HourlyTraffic empty(int hour) {
    return new HourlyTraffic(hour, 0, 0);
  }
}
