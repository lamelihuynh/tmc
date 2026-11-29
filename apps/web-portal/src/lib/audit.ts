import { api, apiBlob } from './api'

/** What the administrator typed. from/to are datetime-local values (local time, no zone). */
export interface AuditForm {
  from: string
  to: string
  action: string
  actor: string
  target: string
}

export const EMPTY_AUDIT_FORM: AuditForm = { from: '', to: '', action: '', actor: '', target: '' }

export interface AuditEntry {
  entryId: string
  occurredAt: string
  source: string | null
  action: string
  actor: string | null
  target: string | null
  details: Record<string, string>
}

/** GET /admin/v1/audit/verification (AC-05). brokenAt is the seq of the first bad entry. */
export interface ChainVerification {
  valid: boolean
  checked: number
  brokenAt: number | null
}

/** datetime-local value ("2026-11-20T08:30") read as local time, as an ISO instant; null if unset. */
export function localToIso(value: string): string | null {
  if (!value) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** Query string shared by search and export: empty fields are left out, text is trimmed. */
export function auditQuery(form: AuditForm): string {
  const params = new URLSearchParams()
  const from = localToIso(form.from)
  const to = localToIso(form.to)
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  for (const key of ['action', 'actor', 'target'] as const) {
    const value = form[key].trim()
    if (value) params.set(key, value)
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** Newest first, whatever order the server used. */
export function newestFirst(entries: AuditEntry[]): AuditEntry[] {
  return [...entries].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
}

/** Details on one line: "k1=v1, k2=v2" with keys sorted. */
export function compactDetails(details: Record<string, string> | null | undefined): string {
  if (!details) return ''
  return Object.keys(details)
    .sort()
    .map((k) => `${k}=${details[k]}`)
    .join(', ')
}

export function chainMessage(v: ChainVerification): string {
  return v.valid
    ? `Nguyên vẹn – đã kiểm ${v.checked} bản ghi`
    : `Phát hiện sửa đổi tại bản ghi seq ${v.brokenAt}`
}

export function exportFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}`
  return `audit-${stamp}.csv`
}

export const searchAudit = (form: AuditForm) =>
  api<AuditEntry[]>(`/admin/v1/audit${auditQuery(form)}`)

export const verifyAuditChain = () => api<ChainVerification>('/admin/v1/audit/verification')

/** FR-27. Accepts JSON too, so a 401/403 body can still be read. */
export const exportAuditCsv = (form: AuditForm) =>
  apiBlob(`/admin/v1/audit/export${auditQuery(form)}`, {
    headers: { Accept: 'text/csv, application/json' },
  })
