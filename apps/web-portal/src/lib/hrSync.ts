// HR/Payroll sync screen (UC-09, FR-30, NFR-08): API calls and the pure helpers behind the
// deadline banner, kept out of the page so they can be unit tested.
import { ApiError, api, describeError } from './api'

export type SyncStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'SYNCED'
  | 'FAILED'
  | 'RETRY_PENDING'
  | 'UNKNOWN'

export const SYNC_STATUSES: SyncStatus[] = [
  'PENDING',
  'IN_PROGRESS',
  'SYNCED',
  'FAILED',
  'RETRY_PENDING',
  'UNKNOWN',
]

export interface PayrollLine {
  employeeUuid: string
  factoryCode: string
  direction: string
  scannedAt: string
  correctsEventId: string | null
}

/** One row of the sync log as GET /admin/v1/hr-sync returns it. */
export interface SyncRecord {
  eventId: string
  status: SyncStatus
  attempts: number
  lastError: string | null
  updatedAt: string
  batchId: string
  attendancePeriod: string | null
  line: PayrollLine | null
  nextAttemptAt: string | null
}

export type DeadlineLevel = 'OK' | 'WARNING' | 'OVERDUE'

/** GET /admin/v1/hr-sync/deadline as sent by hr-integration. */
export interface DeadlineResponse {
  period: string
  deadline: string
  level: DeadlineLevel
  outstanding: Partial<Record<SyncStatus, number>>
  outstandingTotal: number
}

export interface Deadline {
  period: string
  deadline: Date
  level: DeadlineLevel
  /** Statuses with at least one outstanding row, in the order of SYNC_STATUSES. */
  outstanding: { status: SyncStatus; count: number }[]
  outstandingTotal: number
}

const PAYROLL_ZONE = 'Asia/Ho_Chi_Minh'
const LEVELS: DeadlineLevel[] = ['OK', 'WARNING', 'OVERDUE']

/** Checks the answer instead of trusting it: a bad date would show a countdown of NaN. */
export function parseDeadline(body: DeadlineResponse): Deadline {
  const deadline = new Date(body.deadline)
  if (Number.isNaN(deadline.getTime())) throw new Error(`invalid deadline: ${body.deadline}`)
  if (!LEVELS.includes(body.level)) throw new Error(`invalid level: ${body.level}`)
  return {
    period: body.period,
    deadline,
    level: body.level,
    outstanding: SYNC_STATUSES.map((status) => ({
      status,
      count: body.outstanding[status] ?? 0,
    })).filter((o) => o.count > 0),
    outstandingTotal: body.outstandingTotal,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * "còn 2 ngày 03:15:20" before the deadline, "quá hạn 00:05:00" after it. Days are left out when
 * there are none; seconds are rounded down so the text never claims more time than is left.
 */
export function formatCountdown(deadline: Date, now: Date): string {
  const diff = deadline.getTime() - now.getTime()
  const total = Math.floor(Math.abs(diff) / 1000)
  const days = Math.floor(total / 86400)
  const clock = `${pad(Math.floor((total % 86400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
  const span = days > 0 ? `${days} ngày ${clock}` : clock
  return diff > 0 ? `còn ${span}` : `quá hạn ${span}`
}

/** The deadline in Vietnam time whatever the browser's zone, e.g. "12:00 1/12/2026". */
export function formatDeadline(deadline: Date): string {
  return deadline.toLocaleString('vi-VN', {
    timeZone: PAYROLL_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  })
}

/** "2026-11" as "tháng 11/2026". */
export function formatPeriod(period: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(period)
  return match ? `tháng ${Number(match[2])}/${match[1]}` : period
}

/** A scan or retry time in Vietnam time, e.g. "08:01:05 27/11/2026". */
export function formatTime(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString('vi-VN', { timeZone: PAYROLL_ZONE })
}

export const STATUS_LABEL: Record<SyncStatus, string> = {
  PENDING: 'Chờ gửi',
  IN_PROGRESS: 'Đang gửi',
  SYNCED: 'Đã đồng bộ',
  FAILED: 'HR từ chối',
  RETRY_PENDING: 'Chờ thử lại',
  UNKNOWN: 'Chưa xác định',
}

export const DIRECTION_LABEL: Record<string, string> = { ENTRY: 'Vào', EXIT: 'Ra' }

export const LEVEL_LABEL: Record<DeadlineLevel, string> = {
  OK: 'Đúng tiến độ',
  WARNING: 'Sắp đến hạn',
  OVERDUE: 'Quá hạn',
}

/** Rows hr-integration accepts for a manual resend; the others answer 409. */
export function canResend(status: SyncStatus): boolean {
  return status === 'FAILED' || status === 'UNKNOWN' || status === 'RETRY_PENDING'
}

/** First block of a UUID: enough to tell rows apart on screen, the full ID is in the tooltip. */
export function shortId(id: string): string {
  return id.split('-')[0]
}

export async function fetchDeadline(): Promise<Deadline> {
  return parseDeadline(await api<DeadlineResponse>('/admin/v1/hr-sync/deadline'))
}

export function fetchByStatus(status: SyncStatus): Promise<SyncRecord[]> {
  return api<SyncRecord[]>(`/admin/v1/hr-sync?status=${encodeURIComponent(status)}`)
}

/** The two refusals specific to a resend, then the shared messages of describeError. */
export function describeResendError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return 'Không tìm thấy bản ghi đồng bộ này (HTTP 404).'
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'Bản ghi đã đồng bộ hoặc đang được gửi, không gửi lại được (HTTP 409).'
  }
  return describeError(error)
}

export function resend(eventId: string): Promise<SyncRecord> {
  return api<SyncRecord>(`/admin/v1/hr-sync/${encodeURIComponent(eventId)}/retry`, {
    method: 'POST',
  })
}
