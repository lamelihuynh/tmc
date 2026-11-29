package vn.tmc.hrintegration.application.usecase;

import java.time.YearMonth;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import vn.tmc.hrintegration.application.port.out.ISyncLogRepository;
import vn.tmc.hrintegration.domain.PayrollDeadline;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.kernel.IClock;

/**
 * NFR-08 deadline of the payroll period: {@link #check()} feeds the scheduled alert at 08:00 and
 * 12:00 on day 1; {@link #status()} answers the HR screen on any day.
 */
public class PayrollDeadlineCheck {
  public static final String ZONE = "Asia/Ho_Chi_Minh";

  /** Level of a scheduled alert; there is no alert when the period is OK. */
  public enum Level {
    WARNING,
    OVERDUE
  }

  public record Alert(YearMonth period, Level level, long outstanding) {}

  private final ISyncLogRepository log;
  private final IClock clock;

  public PayrollDeadlineCheck(ISyncLogRepository log, IClock clock) {
    this.log = log;
    this.clock = clock;
  }

  /** An alert from 08:00 on day 1 while the previous month still has rows not SYNCED. */
  public Optional<Alert> check() {
    var local = clock.now().atZone(PayrollDeadline.ZONE);
    if (local.getDayOfMonth() != 1 || local.getHour() < 8) {
      return Optional.empty();
    }
    var status = status();
    if (status.level() == PayrollDeadline.Level.OK) {
      return Optional.empty();
    }
    return Optional.of(
        new Alert(
            status.period(), Level.valueOf(status.level().name()), status.outstandingTotal()));
  }

  /**
   * The period due next ({@link PayrollDeadline#periodDueNext}), except that a previous month still
   * outstanding after its deadline is reported instead, as OVERDUE: it is the more urgent one and
   * would otherwise vanish from the screen at 12:00 on day 1.
   */
  public PayrollDeadline status() {
    var now = clock.now();
    var period = PayrollDeadline.periodDueNext(now);
    var overdue = YearMonth.from(now.atZone(PayrollDeadline.ZONE)).minusMonths(1);
    var counts = outstanding(period, overdue);
    if (!period.equals(overdue) && total(counts.get(overdue)) > 0) {
      period = overdue;
    }
    var outstanding = counts.get(period);
    long total = total(outstanding);
    return new PayrollDeadline(
        period,
        PayrollDeadline.deadlineOf(period),
        PayrollDeadline.levelOf(period, total, now),
        outstanding,
        total);
  }

  /** Rows not SYNCED per status, for each of the given periods (one scan per status). */
  private Map<YearMonth, Map<SyncStatus, Long>> outstanding(YearMonth... periods) {
    Map<YearMonth, Map<SyncStatus, Long>> counts = new HashMap<>();
    for (var period : periods) {
      var perStatus = new EnumMap<SyncStatus, Long>(SyncStatus.class);
      for (var status : SyncStatus.values()) {
        if (status != SyncStatus.SYNCED) {
          perStatus.put(status, 0L);
        }
      }
      counts.put(period, perStatus);
    }
    for (var status : SyncStatus.values()) {
      if (status == SyncStatus.SYNCED) {
        continue;
      }
      for (var record : log.byStatus(status)) {
        var perStatus = counts.get(record.attendancePeriod());
        if (perStatus != null) {
          perStatus.merge(status, 1L, Long::sum);
        }
      }
    }
    return counts;
  }

  private static long total(Map<SyncStatus, Long> perStatus) {
    return perStatus.values().stream().mapToLong(Long::longValue).sum();
  }
}
