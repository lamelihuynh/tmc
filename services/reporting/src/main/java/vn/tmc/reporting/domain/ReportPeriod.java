package vn.tmc.reporting.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;

/**
 * An inclusive range of business days for a report. A day is a calendar day in {@link #ZONE}: a
 * scan at 17:00Z belongs to the next day in Viet Nam. At most {@link #MAX_DAYS} days, so one
 * request cannot scan the whole read model.
 */
public record ReportPeriod(LocalDate from, LocalDate to) {
  /** All factories are in Viet Nam (UTC+7, no daylight saving time). */
  public static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

  public static final int MAX_DAYS = 62;

  public ReportPeriod {
    if (from == null || to == null) {
      throw new InvalidReportRequestException("from and to are required");
    }
    if (to.isBefore(from)) {
      throw new InvalidReportRequestException("to is before from");
    }
    if (ChronoUnit.DAYS.between(from, to) + 1 > MAX_DAYS) {
      throw new InvalidReportRequestException("period longer than " + MAX_DAYS + " days");
    }
  }

  public static ReportPeriod singleDay(LocalDate day) {
    return new ReportPeriod(day, day);
  }

  public static LocalDate dayOf(Instant instant) {
    return instant.atZone(ZONE).toLocalDate();
  }

  public static int hourOf(Instant instant) {
    return instant.atZone(ZONE).getHour();
  }

  /** First instant of {@code from}. */
  public Instant start() {
    return from.atStartOfDay(ZONE).toInstant();
  }

  /** First instant after {@code to}. */
  public Instant endExclusive() {
    return to.plusDays(1).atStartOfDay(ZONE).toInstant();
  }

  public boolean contains(Instant instant) {
    return !instant.isBefore(start()) && instant.isBefore(endExclusive());
  }

  public List<LocalDate> days() {
    return from.datesUntil(to.plusDays(1)).toList();
  }
}
