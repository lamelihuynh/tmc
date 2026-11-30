import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setUnauthenticatedHandler } from './api'
import {
  type AuditEntry,
  EMPTY_AUDIT_FORM,
  auditQuery,
  chainMessage,
  compactDetails,
  exportAuditCsv,
  exportFileName,
  localToIso,
  newestFirst,
} from './audit'
import { type Session, loadSession, saveSession } from './session'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  }
}

const admin: Session = {
  username: 'admin1',
  subject: '0192a1c0-0000-7000-8000-00000000a009',
  roles: ['SYSTEM_ADMIN'],
  accessToken: 'header.payload.signature',
  expiresAt: '2999-01-01T00:00:00Z',
}

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

beforeEach(() => {
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('localStorage', memoryStorage())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('auditQuery', () => {
  it('is empty when nothing is filled in', () => {
    expect(auditQuery(EMPTY_AUDIT_FORM)).toBe('')
  })

  it('sends trimmed text filters and leaves blanks out', () => {
    const q = auditQuery({ ...EMPTY_AUDIT_FORM, action: ' LOGIN_FAILED ', target: 'gate:G1' })
    expect(q).toBe('?action=LOGIN_FAILED&target=gate%3AG1')
  })

  it('turns datetime-local values into ISO instants', () => {
    const q = new URLSearchParams(
      auditQuery({ ...EMPTY_AUDIT_FORM, from: '2026-11-20T08:30', to: '2026-11-21T00:00' }),
    )
    expect(q.get('from')).toBe(new Date(2026, 10, 20, 8, 30).toISOString())
    expect(q.get('to')).toBe(new Date(2026, 10, 21, 0, 0).toISOString())
  })

  it('escapes characters that would break the query string', () => {
    const q = new URLSearchParams(auditQuery({ ...EMPTY_AUDIT_FORM, actor: 'a&b=c' }))
    expect(q.get('actor')).toBe('a&b=c')
  })
})

describe('localToIso', () => {
  it('is null for an empty or invalid value', () => {
    expect(localToIso('')).toBeNull()
    expect(localToIso('not a date')).toBeNull()
  })
})

describe('display helpers', () => {
  const entry = (occurredAt: string): AuditEntry => ({
    entryId: occurredAt,
    occurredAt,
    source: 's',
    action: 'A',
    actor: null,
    target: null,
    details: {},
  })

  it('orders entries newest first', () => {
    const sorted = newestFirst([
      entry('2026-11-20T08:00:00Z'),
      entry('2026-11-20T10:00:00Z'),
      entry('2026-11-20T09:00:00Z'),
    ])
    expect(sorted.map((e) => e.occurredAt)).toEqual([
      '2026-11-20T10:00:00Z',
      '2026-11-20T09:00:00Z',
      '2026-11-20T08:00:00Z',
    ])
  })

  it('shows details on one line with sorted keys', () => {
    expect(compactDetails({ reasonCode: 'R1', gateId: 'G1' })).toBe('gateId=G1, reasonCode=R1')
    expect(compactDetails({})).toBe('')
    expect(compactDetails(null)).toBe('')
  })

  it('states whether the hash chain is intact and where it breaks', () => {
    expect(chainMessage({ valid: true, checked: 42, brokenAt: null })).toBe(
      'Nguyên vẹn – đã kiểm 42 bản ghi',
    )
    expect(chainMessage({ valid: false, checked: 7, brokenAt: 7 })).toBe(
      'Phát hiện sửa đổi tại bản ghi seq 7',
    )
  })

  it('names the export file after the local date and time', () => {
    expect(exportFileName(new Date(2026, 10, 5, 9, 7))).toBe('audit-20261105-0907.csv')
  })
})

describe('exportAuditCsv', () => {
  it('sends the token in the Authorization header, never in the URL', async () => {
    saveSession(admin)
    const fetch = vi.fn<Fetch>(
      async () =>
        new Response('occurredAt,source,action,actor,target,details\r\n', {
          status: 200,
          headers: { 'Content-Type': 'text/csv' },
        }),
    )
    vi.stubGlobal('fetch', fetch)

    const blob = await exportAuditCsv({ ...EMPTY_AUDIT_FORM, target: 'gate:G1' })

    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/admin/v1/audit/export?target=gate%3AG1')
    expect(String(url)).not.toContain(admin.accessToken)
    const headers = init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer header.payload.signature')
    expect(headers.Accept).toContain('text/csv')
    expect(headers).not.toHaveProperty('Content-Type')
    expect(await blob.text()).toContain('occurredAt,source')
  })

  it('throws an ApiError with the status when the server refuses', async () => {
    saveSession(admin)
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async () => new Response('{"error":"FORBIDDEN"}', { status: 403 })),
    )

    const failure = await exportAuditCsv(EMPTY_AUDIT_FORM).catch((e) => e)

    expect(failure).toBeInstanceOf(ApiError)
    expect((failure as ApiError).status).toBe(403)
    expect((failure as ApiError).body).toEqual({ error: 'FORBIDDEN' })
  })

  it('signs out on 401 like every other call', async () => {
    saveSession(admin)
    const onUnauthenticated = vi.fn()
    setUnauthenticatedHandler(onUnauthenticated)
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async () => new Response('', { status: 401 })),
    )

    await expect(exportAuditCsv(EMPTY_AUDIT_FORM)).rejects.toBeInstanceOf(ApiError)

    expect(onUnauthenticated).toHaveBeenCalledOnce()
    expect(loadSession()).toBeNull()
  })
})
