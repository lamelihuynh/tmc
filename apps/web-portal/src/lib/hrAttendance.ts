// HR side of attendance (UC-09, FR-26, FR-20): the anomaly queue, corrections of a counted pass and
// verification of a manual gate opening. Contract: docs/api/internal-attendance.openapi.yaml, paths
// under /hr/v1 of the attendance service. Every call needs the HR_STAFF role.
import { ApiError, api, describeError } from './api'

export type Direction = 'ENTRY' | 'EXIT'
export const DIRECTIONS: Direction[] = ['ENTRY', 'EXIT']

export const DIRECTION_TEXT: Record<Direction, string> = { ENTRY: 'Vào', EXIT: 'Ra' }

export const FACTORIES = ['BD', 'LA']

/** The two flags the offline ingest sets (attendance domain enum Anomaly). */
export type AnomalyCode = 'TOKEN_REUSED_OFFLINE' | 'ANTI_PASSBACK_OFFLINE'

export const ANOMALY_TEXT: Record<AnomalyCode, string> = {
  TOKEN_REUSED_OFFLINE: 'QR bị dùng lại ở hai kiosk khi mất mạng',
  ANTI_PASSBACK_OFFLINE: 'Hai lượt cùng chiều liên tiếp khi kiosk mất mạng (vi phạm anti-passback)',
}

export function describeAnomaly(code: string): string {
  return ANOMALY_TEXT[code as AnomalyCode] ?? 'Bất thường chưa có mô tả'
}

export interface AnomalyView {
  attemptId: string
  employeeUuid: string | null
  factoryCode: string
  gateId: string
  direction: Direction | null
  anomaly: AnomalyCode
  status: string
  scannedAt: string
  updatedAt: string
}

export interface AnomalyFilter {
  factory: string
  /** Values of datetime-local inputs, in the browser's time zone; empty means no bound. */
  fromLocal: string
  toLocal: string
}

/** The server accepts any UPPER_SNAKE_CASE code (HrReason) so free text cannot carry personal data. */
export const REASON_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/

export interface ReasonOption {
  code: string
  label: string
}

/** Suggested codes; the server keeps no list, so HR may also type another code. */
export const CORRECTION_REASONS: ReasonOption[] = [
  { code: 'WRONG_DIRECTION', label: 'Ghi sai chiều vào/ra' },
  { code: 'WRONG_TIME', label: 'Ghi sai giờ quét' },
  { code: 'SUPERVISOR_CONFIRMED', label: 'Quản lý xưởng xác nhận' },
]

export const VERIFICATION_REASONS: ReasonOption[] = [
  { code: 'IDENTITY_CONFIRMED_BY_HR', label: 'HR đã xác minh danh tính' },
  { code: 'SUPERVISOR_CONFIRMED', label: 'Quản lý xưởng xác nhận' },
]

/** Value of the reason select that switches to a typed code. */
export const OTHER_REASON = 'OTHER'

export function resolveReason(choice: string, custom: string): string {
  return choice === OTHER_REASON ? custom.trim().toUpperCase() : choice
}

export function isValidReason(reason: string): boolean {
  return REASON_PATTERN.test(reason)
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

/** A datetime-local value (local wall clock) as an ISO-8601 instant, or null when empty or invalid. */
export function localInputToIso(value: string): string | null {
  if (!value) return null
  const time = new Date(value)
  return Number.isNaN(time.getTime()) ? null : time.toISOString()
}

export function formatTime(iso: string): string {
  const time = new Date(iso)
  return Number.isNaN(time.getTime()) ? iso : time.toLocaleString('vi-VN')
}

export function anomaliesPath(filter: AnomalyFilter): string {
  const params = new URLSearchParams()
  if (filter.factory) params.set('factory', filter.factory)
  const from = localInputToIso(filter.fromLocal)
  const to = localInputToIso(filter.toLocal)
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const query = params.toString()
  return query ? `/hr/v1/anomalies?${query}` : '/hr/v1/anomalies'
}

/** Checks the filter before calling; returns a message, or null when it can be sent. */
export function validateFilter(filter: AnomalyFilter): string | null {
  const from = localInputToIso(filter.fromLocal)
  const to = localInputToIso(filter.toLocal)
  if (filter.fromLocal && !from) return 'Thời điểm "Từ" không hợp lệ.'
  if (filter.toLocal && !to) return 'Thời điểm "Đến" không hợp lệ.'
  if (from && to && from > to) return '"Từ" phải trước "Đến".'
  return null
}

export interface CorrectionDraft {
  attemptId: string
  direction: Direction
  scannedAtLocal: string
  reason: string
}

export interface CorrectionRequest {
  correctionId: string
  direction: Direction
  scannedAt: string
  reason: string
}

export interface AttendanceCorrection {
  correctionId: string
  originalAttemptId: string
  revision: number
  employeeUuid: string
  direction: Direction
  scannedAt: string
  previousDirection: Direction
  previousScannedAt: string
  reason: string
  correctedBy: string
  source: string
  correctedAt: string
}

export interface CorrectionView {
  correction: AttendanceCorrection
  idempotentReplay: boolean
  aggregateVersion: number
}

export interface VerificationResult {
  attemptId: string
  verifiedBy: string
  reason: string
  verifiedAt: string
  aggregateVersion: number
  idempotentReplay: boolean
}

function validateAttemptId(attemptId: string): string | null {
  return isUuid(attemptId.trim()) ? null : 'Mã lượt phải là UUID.'
}

function validateReason(reason: string): string | null {
  return isValidReason(reason)
    ? null
    : 'Lý do phải là mã viết hoa dạng MA_LY_DO (2-64 ký tự), không nhập tên người hay câu tự do.'
}

export function validateCorrection(draft: CorrectionDraft): string | null {
  const attempt = validateAttemptId(draft.attemptId)
  if (attempt) return attempt
  if (!DIRECTIONS.includes(draft.direction)) return 'Chiều phải là Vào hoặc Ra.'
  if (!localInputToIso(draft.scannedAtLocal)) return 'Cần nhập giờ quét đúng.'
  return validateReason(draft.reason)
}

export function validateVerification(attemptId: string, reason: string): string | null {
  return validateAttemptId(attemptId) ?? validateReason(reason)
}

/**
 * correctionId is the idempotency key: a retry of the same correction must send the same key, and a
 * different correction a new one (reusing a key for other content is a 409 CORRECTION_CONFLICT).
 * The key therefore follows the content of the draft.
 */
export interface PendingCorrection {
  fingerprint: string
  correctionId: string
}

function fingerprint(draft: CorrectionDraft): string {
  return JSON.stringify([
    draft.attemptId.trim().toLowerCase(),
    draft.direction,
    localInputToIso(draft.scannedAtLocal),
    draft.reason,
  ])
}

export function pendingCorrectionFor(
  draft: CorrectionDraft,
  previous: PendingCorrection | null,
  newId: () => string = () => crypto.randomUUID(),
): PendingCorrection {
  const key = fingerprint(draft)
  if (previous && previous.fingerprint === key) return previous
  return { fingerprint: key, correctionId: newId() }
}

export function buildCorrection(
  draft: CorrectionDraft,
  correctionId: string,
): { path: string; body: CorrectionRequest } {
  const scannedAt = localInputToIso(draft.scannedAtLocal)
  if (!scannedAt) throw new Error('scannedAt is required')
  return {
    path: `/hr/v1/attendance/${encodeURIComponent(draft.attemptId.trim())}/corrections`,
    body: { correctionId, direction: draft.direction, scannedAt, reason: draft.reason },
  }
}

export function buildVerification(
  attemptId: string,
  reason: string,
): { path: string; body: { reason: string } } {
  return {
    path: `/hr/v1/attempts/${encodeURIComponent(attemptId.trim())}/verify-manual`,
    body: { reason },
  }
}

export function listAnomalies(filter: AnomalyFilter): Promise<AnomalyView[]> {
  return api<AnomalyView[]>(anomaliesPath(filter))
}

export function submitCorrection(draft: CorrectionDraft, correctionId: string) {
  const { path, body } = buildCorrection(draft, correctionId)
  return api<CorrectionView>(path, { method: 'POST', body: JSON.stringify(body) })
}

export function submitVerification(attemptId: string, reason: string) {
  const { path, body } = buildVerification(attemptId, reason)
  return api<VerificationResult>(path, { method: 'POST', body: JSON.stringify(body) })
}

/** Error codes of the attendance ApiExceptionHandler, in words HR can act on. */
const ERROR_TEXT: Record<string, string> = {
  CORRECTION_CONFLICT:
    'Mã hiệu chỉnh này đã được dùng cho nội dung khác. Tải lại và nhập lại hiệu chỉnh (HTTP 409).',
  ATTENDANCE_NOT_COUNTED:
    'Lượt này chưa được tính công (đang bất thường hoặc là lượt mở tay chưa xác minh) nên chưa hiệu chỉnh được (HTTP 409).',
  MANUAL_ATTENDANCE_NOT_VERIFIABLE:
    'Lượt này không phải lượt mở tay đã qua cổng, đang bất thường hoặc thiếu nhân viên/chiều nên không xác minh được (HTTP 409).',
  ATTEMPT_NOT_FOUND: 'Không tìm thấy lượt quét với mã này (HTTP 404).',
  ILLEGAL_TRANSITION: 'Trạng thái lượt không cho phép thao tác này (HTTP 409).',
  BAD_REQUEST: 'Dữ liệu gửi lên không hợp lệ (HTTP 400).',
}

export function describeHrError(error: unknown): string {
  if (error instanceof ApiError && error.body && typeof error.body === 'object') {
    const code = (error.body as { error?: unknown }).error
    if (typeof code === 'string' && Object.hasOwn(ERROR_TEXT, code)) return ERROR_TEXT[code]
  }
  return describeError(error)
}
