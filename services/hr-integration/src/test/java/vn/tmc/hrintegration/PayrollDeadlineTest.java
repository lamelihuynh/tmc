package vn.tmc.hrintegration;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.YearMonth;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import vn.tmc.hrintegration.adapter.out.inmem.InMemorySyncLogRepository;
import vn.tmc.hrintegration.application.usecase.PayrollDeadlineCheck;
import vn.tmc.hrintegration.domain.PayrollDeadline;
import vn.tmc.hrintegration.domain.PayrollDeadline.Level;
import vn.tmc.hrintegration.domain.SyncRecord;
import vn.tmc.hrintegration.domain.SyncStatus;
import vn.tmc.platform.kernel.Ids;

/** NFR-08: period due next, its 12:00 deadline and the level, on any day (Vietnam is UTC+7). */
class PayrollDeadlineTest {
  private static final YearMonth NOVEMBER = YearMonth.of(2026, 11);
  private static final YearMonth DECEMBER = YearMonth.of(2026, 12);
  private static final Instant NOVEMBER_DEADLINE = Instant.parse("2026-12-01T05:00:00Z");

  private final AtomicReference<Instant> now = new AtomicReference<>();
  private final InMemorySyncLogRepository log = new InMemorySyncLogRepository();
  private final PayrollDeadlineCheck check = new PayrollDeadlineCheck(log, now::get);

  private void row(SyncStatus status, YearMonth period) {
    var id = Ids.uuidV7();
    log.save(new SyncRecord(id, status, 1, null, Instant.EPOCH, 1, id, period));
  }

  private PayrollDeadline at(String instant) {
    now.set(Instant.parse(instant));
    return check.status();
  }

  @Test
  void should_put_the_deadline_at_noon_vietnam_time_on_day_one_of_the_next_month() {
    assertThat(PayrollDeadline.deadlineOf(NOVEMBER)).isEqualTo(NOVEMBER_DEADLINE);
    assertThat(PayrollDeadline.deadlineOf(DECEMBER))
        .isEqualTo(Instant.parse("2027-01-01T05:00:00Z"));
  }

  @Test
  void should_answer_the_current_month_in_the_middle_of_it() {
    row(SyncStatus.UNKNOWN, NOVEMBER);

    var status = at("2026-11-15T03:00:00Z");

    assertThat(status.period()).isEqualTo(NOVEMBER);
    assertThat(status.deadline()).isEqualTo(NOVEMBER_DEADLINE);
    assertThat(status.level()).isEqualTo(Level.OK); // outstanding, but long before 08:00 on day 1
    assertThat(status.outstandingTotal()).isEqualTo(1);
  }

  @Test
  void should_use_the_local_date_not_the_utc_date() {
    // 00:30 on 1 December in Vietnam is still 30 November in UTC
    var status = at("2026-11-30T17:30:00Z");

    assertThat(status.period()).isEqualTo(NOVEMBER);
    assertThat(status.deadline()).isEqualTo(NOVEMBER_DEADLINE);
  }

  @Test
  void should_warn_from_eight_until_just_before_noon_on_day_one() {
    row(SyncStatus.RETRY_PENDING, NOVEMBER);

    assertThat(at("2026-12-01T00:59:59Z").level()).isEqualTo(Level.OK); // 07:59:59
    assertThat(at("2026-12-01T01:00:00Z").level()).isEqualTo(Level.WARNING); // 08:00
    var lastSecond = at("2026-12-01T04:59:59Z"); // 11:59:59
    assertThat(lastSecond.level()).isEqualTo(Level.WARNING);
    assertThat(lastSecond.period()).isEqualTo(NOVEMBER);
  }

  @Test
  void should_report_the_previous_month_as_overdue_while_it_is_outstanding_after_noon() {
    row(SyncStatus.FAILED, NOVEMBER);

    for (var instant : new String[] {"2026-12-01T05:00:00Z", "2026-12-20T03:00:00Z"}) {
      var status = at(instant);
      assertThat(status.period()).isEqualTo(NOVEMBER);
      assertThat(status.deadline()).isEqualTo(NOVEMBER_DEADLINE);
      assertThat(status.level()).isEqualTo(Level.OVERDUE);
    }
  }

  @Test
  void should_move_to_the_current_month_at_noon_when_the_previous_one_is_complete() {
    row(SyncStatus.SYNCED, NOVEMBER);
    row(SyncStatus.PENDING, DECEMBER);

    var status = at("2026-12-01T05:00:00Z");

    assertThat(status.period()).isEqualTo(DECEMBER);
    assertThat(status.deadline()).isEqualTo(Instant.parse("2027-01-01T05:00:00Z"));
    assertThat(status.level()).isEqualTo(Level.OK);
    assertThat(status.outstandingTotal()).isEqualTo(1);
  }

  @Test
  void should_be_ok_on_day_one_when_nothing_is_outstanding() {
    row(SyncStatus.SYNCED, NOVEMBER);

    var status = at("2026-12-01T02:00:00Z");

    assertThat(status.period()).isEqualTo(NOVEMBER);
    assertThat(status.level()).isEqualTo(Level.OK);
    assertThat(status.outstandingTotal()).isZero();
  }

  @Test
  void should_count_outstanding_rows_per_status_for_the_period_only() {
    row(SyncStatus.UNKNOWN, NOVEMBER);
    row(SyncStatus.UNKNOWN, NOVEMBER);
    row(SyncStatus.FAILED, NOVEMBER);
    row(SyncStatus.SYNCED, NOVEMBER);
    row(SyncStatus.UNKNOWN, YearMonth.of(2026, 10));
    row(SyncStatus.UNKNOWN, null);

    var status = at("2026-12-01T03:00:00Z");

    assertThat(status.outstanding())
        .containsEntry(SyncStatus.UNKNOWN, 2L)
        .containsEntry(SyncStatus.FAILED, 1L)
        .containsEntry(SyncStatus.RETRY_PENDING, 0L)
        .containsEntry(SyncStatus.PENDING, 0L)
        .containsEntry(SyncStatus.IN_PROGRESS, 0L)
        .doesNotContainKey(SyncStatus.SYNCED);
    assertThat(status.outstandingTotal()).isEqualTo(3);
  }

  @Test
  void should_cross_the_year_boundary() {
    var status = at("2027-01-01T04:00:00Z"); // 11:00 on 1 January

    assertThat(status.period()).isEqualTo(DECEMBER);
    assertThat(status.deadline()).isEqualTo(Instant.parse("2027-01-01T05:00:00Z"));
  }
}
