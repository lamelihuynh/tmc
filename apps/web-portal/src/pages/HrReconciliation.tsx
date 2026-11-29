import { type CSSProperties, useCallback, useEffect, useState } from 'react'
import { describeError } from '../lib/api'
import {
  type Deadline,
  type DeadlineLevel,
  type SyncRecord,
  type SyncStatus,
  DIRECTION_LABEL,
  LEVEL_LABEL,
  STATUS_LABEL,
  SYNC_STATUSES,
  canResend,
  describeResendError,
  fetchByStatus,
  fetchDeadline,
  formatCountdown,
  formatDeadline,
  formatPeriod,
  formatTime,
  resend,
  shortId,
} from '../lib/hrSync'

/** Banner colours per level; inline because the shared stylesheet is owned by the app shell. */
const LEVEL_STYLE: Record<DeadlineLevel, CSSProperties> = {
  OK: { background: '#e6f4ea', color: '#1b6e3c', borderColor: '#1b6e3c' },
  WARNING: { background: '#fff4d6', color: '#7a4f01', borderColor: '#b07800' },
  OVERDUE: { background: '#fde7e6', color: '#b3261e', borderColor: '#b3261e' },
}

const BANNER: CSSProperties = {
  border: '1px solid',
  borderRadius: 6,
  padding: '8px 12px',
  margin: '8px 0 16px',
}

/** How often the deadline is asked again: the level changes at 08:00 and when rows settle. */
const DEADLINE_REFRESH_MS = 60_000

function DeadlineBanner({ deadline, now }: { deadline: Deadline; now: Date }) {
  return (
    <section
      aria-label="Hạn đồng bộ kỳ lương"
      style={{ ...BANNER, ...LEVEL_STYLE[deadline.level] }}
    >
      <strong>
        {LEVEL_LABEL[deadline.level]}: kỳ lương {formatPeriod(deadline.period)}
      </strong>
      <div>
        Hạn gửi HR/Payroll: {formatDeadline(deadline.deadline)} (
        {formatCountdown(deadline.deadline, now)})
      </div>
      <div>
        Chưa đồng bộ: {deadline.outstandingTotal}
        {deadline.outstanding.length > 0 &&
          ` (${deadline.outstanding.map((o) => `${STATUS_LABEL[o.status]}: ${o.count}`).join(', ')})`}
      </div>
    </section>
  )
}

/**
 * Sync state of attendance sent to HR/Payroll (UC-09, FR-30) and the 12:00 deadline of the payroll
 * period (NFR-08). UNKNOWN means HR may or may not have stored the record: it is never treated as
 * failed or as sent, and a resend of it is looked up at HR first. TODO Team D: reconciliation of the
 * month against Attendance.
 */
export default function HrReconciliation() {
  const [status, setStatus] = useState<SyncStatus>('UNKNOWN')
  const [rows, setRows] = useState<SyncRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deadline, setDeadline] = useState<Deadline | null>(null)
  const [deadlineError, setDeadlineError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [sending, setSending] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadDeadline = useCallback(async () => {
    try {
      setDeadline(await fetchDeadline())
      setDeadlineError(null)
    } catch (e) {
      setDeadlineError(describeError(e))
    }
  }, [])

  useEffect(() => {
    void loadDeadline()
    const refresh = setInterval(() => void loadDeadline(), DEADLINE_REFRESH_MS)
    return () => clearInterval(refresh)
  }, [loadDeadline])

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(tick)
  }, [])

  const load = async () => {
    setError(null)
    try {
      setRows(await fetchByStatus(status))
    } catch (e) {
      setRows(null)
      setError(describeError(e))
    }
  }

  const resendRow = async (eventId: string) => {
    setSending(eventId)
    setNotice(null)
    setError(null)
    try {
      const after = await resend(eventId)
      setNotice(`Đã gửi lại ${shortId(eventId)}: trạng thái mới ${STATUS_LABEL[after.status]}.`)
      await Promise.all([load(), loadDeadline()])
    } catch (e) {
      setError(describeResendError(e))
    } finally {
      setSending(null)
    }
  }

  return (
    <>
      <h2>Đồng bộ sang HR/Payroll</h2>
      {deadline && <DeadlineBanner deadline={deadline} now={now} />}
      {deadlineError && (
        <p role="alert" className="error">
          Không tải được hạn đồng bộ: {deadlineError}
        </p>
      )}
      <label>
        Trạng thái
        <select value={status} onChange={(e) => setStatus(e.target.value as SyncStatus)}>
          {SYNC_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]} ({s})
            </option>
          ))}
        </select>
      </label>
      <button onClick={load}>Tải</button>
      {notice && (
        <p role="status" className="ok">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {rows && rows.length === 0 && <p className="hint">Không có bản ghi nào ở trạng thái này.</p>}
      {rows && rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Sự kiện</th>
                <th>Nhân viên</th>
                <th>Nhà máy</th>
                <th>Chiều</th>
                <th>Giờ quét</th>
                <th>Kỳ</th>
                <th>Trạng thái</th>
                <th>Số lần</th>
                <th>Thử lại lúc</th>
                <th>Lỗi gần nhất</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.eventId}>
                  <td title={r.eventId}>{shortId(r.eventId)}</td>
                  <td title={r.line?.employeeUuid}>{r.line ? shortId(r.line.employeeUuid) : ''}</td>
                  <td>{r.line?.factoryCode ?? ''}</td>
                  <td>{r.line ? (DIRECTION_LABEL[r.line.direction] ?? r.line.direction) : ''}</td>
                  <td>{formatTime(r.line?.scannedAt ?? null)}</td>
                  <td>{r.attendancePeriod ? formatPeriod(r.attendancePeriod) : ''}</td>
                  <td>{STATUS_LABEL[r.status] ?? r.status}</td>
                  <td>{r.attempts}</td>
                  <td>{formatTime(r.nextAttemptAt)}</td>
                  <td>{r.lastError ?? ''}</td>
                  <td>
                    {canResend(r.status) && (
                      <button
                        onClick={() => resendRow(r.eventId)}
                        disabled={sending !== null}
                        aria-label={`Gửi lại ${shortId(r.eventId)}`}
                      >
                        {sending === r.eventId ? 'Đang gửi…' : 'Gửi lại'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
