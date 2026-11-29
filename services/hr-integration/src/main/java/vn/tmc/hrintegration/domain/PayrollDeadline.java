package vn.tmc.hrintegration.domain;

import java.time.Instant;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

/**
 * Where a payroll period stands against its deadline (NFR-08, AC-07): the attendance of a month
 * must be at HR/Payroll before 12:00 on day 1 of the next month, Vietnam time. 08:00 that morning
 * is the internal warning mark (document.md 3.4).
 *
 * @param deadline 12:00 local on day 1 of the month after {@code period}
 * @param outstanding rows of the period not yet SYNCED, per status (every status except SYNCED)
 */
public record PayrollDeadline(
    YearMonth period,
    Instant deadline,
    Level level,
    Map<SyncStatus, Long> outstanding,
    long outstandingTotal) {

  public static final ZoneId ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
  private static final LocalTime DUE_AT = LocalTime.NOON;
  private static final LocalTime WARN_FROM = LocalTime.of(8, 0);

  /** OK also covers a period with outstanding rows while its warning mark is still ahead. */
  public enum Level {
    OK,
    WARNING,
    OVERDUE
  }

  public PayrollDeadline {
    var copy = new EnumMap<SyncStatus, Long>(SyncStatus.class);
    copy.putAll(outstanding);
    outstanding = Collections.unmodifiableMap(copy);
  }

  public static Instant deadlineOf(YearMonth period) {
    return period.plusMonths(1).atDay(1).atTime(DUE_AT).atZone(ZONE).toInstant();
  }

  /** The previous month until 12:00 on day 1, then the current month. */
  public static YearMonth periodDueNext(Instant now) {
    var previous = YearMonth.from(now.atZone(ZONE)).minusMonths(1);
    return now.isBefore(deadlineOf(previous)) ? previous : previous.plusMonths(1);
  }

  /**
   * OK when nothing is outstanding or before 08:00 on day 1 of the next month, WARNING from then
   * until the deadline, OVERDUE once it has passed.
   */
  public static Level levelOf(YearMonth period, long outstanding, Instant now) {
    if (outstanding == 0) {
      return Level.OK;
    }
    if (!now.isBefore(deadlineOf(period))) {
      return Level.OVERDUE;
    }
    var warnFrom = period.plusMonths(1).atDay(1).atTime(WARN_FROM).atZone(ZONE).toInstant();
    return now.isBefore(warnFrom) ? Level.OK : Level.WARNING;
  }
}
