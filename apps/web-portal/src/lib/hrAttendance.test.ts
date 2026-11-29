import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import {
  type CorrectionDraft,
  OTHER_REASON,
  anomaliesPath,
  buildCorrection,
  buildVerification,
  describeAnomaly,
  describeHrError,
  isValidReason,
  listAnomalies,
  localInputToIso,
  pendingCorrectionFor,
  resolveReason,
  submitCorrection,
  submitVerification,
  validateCorrection,
  validateFilter,
  validateVerification,
} from './hrAttendance'

const ATTEMPT = '0192a1c0-0000-7000-8000-0000000000a1'

const draft: CorrectionDraft = {
  attemptId: ATTEMPT,
  direction: 'EXIT',
  scannedAtLocal: '2026-11-20T17:05',
  reason: 'WRONG_DIRECTION',
}

/** The datetime-local value read in the test machine's time zone, like the browser does. */
const localIso = (value: string) => new Date(value).toISOString()

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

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

function respond(status: number, body: unknown) {
  return vi.fn<Fetch>(
    async () => new Response(body === null ? '' : JSON.stringify(body), { status }),
  )
}

beforeEach(() => {
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('localStorage', memoryStorage())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('anomaly codes', () => {
  it('explains both offline anomalies in Vietnamese', () => {
    expect(describeAnomaly('TOKEN_REUSED_OFFLINE')).toBe('QR bị dùng lại ở hai kiosk khi mất mạng')
    expect(describeAnomaly('ANTI_PASSBACK_OFFLINE')).toContain('anti-passback')
  })

  it('does not break on a code added later by the server', () => {
    expect(describeAnomaly('SOMETHING_NEW')).toBe('Bất thường chưa có mô tả')
  })
})

describe('anomaliesPath', () => {
  it('sends no query string without filters', () => {
    expect(anomaliesPath({ factory: '', fromLocal: '', toLocal: '' })).toBe('/hr/v1/anomalies')
  })

  it('turns the local date inputs into ISO instants', () => {
    const path = anomaliesPath({
      factory: 'LA',
      fromLocal: '2026-11-20T00:00',
      toLocal: '2026-11-21T00:00',
    })
    const url = new URL(path, 'http://portal')
    expect(url.pathname).toBe('/hr/v1/anomalies')
    expect(url.searchParams.get('factory')).toBe('LA')
    expect(url.searchParams.get('from')).toBe(localIso('2026-11-20T00:00'))
    expect(url.searchParams.get('to')).toBe(localIso('2026-11-21T00:00'))
  })

  it('rejects a range that ends before it starts', () => {
    expect(
      validateFilter({ factory: '', fromLocal: '2026-11-21T00:00', toLocal: '2026-11-20T00:00' }),
    ).toContain('trước')
    expect(validateFilter({ factory: 'BD', fromLocal: '', toLocal: '' })).toBeNull()
  })
})

describe('localInputToIso', () => {
  it('returns null for empty or invalid input', () => {
    expect(localInputToIso('')).toBeNull()
    expect(localInputToIso('not a date')).toBeNull()
  })
})

describe('reason codes', () => {
  it('accepts UPPER_SNAKE_CASE codes like the server pattern', () => {
    expect(isValidReason('WRONG_DIRECTION')).toBe(true)
    expect(isValidReason('A1')).toBe(true)
  })

  it('refuses free text, lower case, one letter and over-long codes', () => {
    expect(isValidReason('Nguyen Van A quen quet')).toBe(false)
    expect(isValidReason('wrong_direction')).toBe(false)
    expect(isValidReason('_WRONG')).toBe(false)
    expect(isValidReason('A')).toBe(false)
    expect(isValidReason('A'.repeat(65))).toBe(false)
  })

  it('uses the typed code, trimmed and upper-cased, when HR picks another code', () => {
    expect(resolveReason(OTHER_REASON, '  late_badge ')).toBe('LATE_BADGE')
    expect(resolveReason('WRONG_TIME', 'ignored')).toBe('WRONG_TIME')
  })
})

describe('validation', () => {
  it('accepts a complete correction', () => {
    expect(validateCorrection(draft)).toBeNull()
  })

  it('names what is missing in a correction', () => {
    expect(validateCorrection({ ...draft, attemptId: '123' })).toContain('UUID')
    expect(validateCorrection({ ...draft, scannedAtLocal: '' })).toContain('giờ quét')
    expect(validateCorrection({ ...draft, reason: 'quen quet' })).toContain('mã viết hoa')
  })

  it('requires a valid attempt and reason code to verify a manual opening', () => {
    expect(validateVerification(ATTEMPT, 'IDENTITY_CONFIRMED_BY_HR')).toBeNull()
    expect(validateVerification('', 'IDENTITY_CONFIRMED_BY_HR')).toContain('UUID')
    expect(validateVerification(ATTEMPT, '')).toContain('mã viết hoa')
  })
})

describe('correctionId', () => {
  it('keeps the same key when the same correction is sent again', () => {
    const first = pendingCorrectionFor(draft, null, () => 'id-1')
    const retry = pendingCorrectionFor({ ...draft }, first, () => 'id-2')
    expect(first.correctionId).toBe('id-1')
    expect(retry.correctionId).toBe('id-1')
  })

  it('takes a new key as soon as the content changes', () => {
    const first = pendingCorrectionFor(draft, null, () => 'id-1')
    const changed = pendingCorrectionFor({ ...draft, direction: 'ENTRY' }, first, () => 'id-2')
    expect(changed.correctionId).toBe('id-2')
  })

  it('generates a random UUID by default', () => {
    const a = pendingCorrectionFor(draft, null)
    const b = pendingCorrectionFor({ ...draft, reason: 'WRONG_TIME' }, null)
    expect(a.correctionId).toMatch(/^[0-9a-f-]{36}$/)
    expect(a.correctionId).not.toBe(b.correctionId)
  })
})

describe('request builders', () => {
  it('builds the correction body of the API, without the actor', () => {
    const { path, body } = buildCorrection(draft, 'c-1')
    expect(path).toBe(`/hr/v1/attendance/${ATTEMPT}/corrections`)
    expect(body).toEqual({
      correctionId: 'c-1',
      direction: 'EXIT',
      scannedAt: localIso('2026-11-20T17:05'),
      reason: 'WRONG_DIRECTION',
    })
    expect(body).not.toHaveProperty('correctedBy')
  })

  it('builds the manual verification body with only the reason', () => {
    const { path, body } = buildVerification(` ${ATTEMPT} `, 'IDENTITY_CONFIRMED_BY_HR')
    expect(path).toBe(`/hr/v1/attempts/${ATTEMPT}/verify-manual`)
    expect(body).toEqual({ reason: 'IDENTITY_CONFIRMED_BY_HR' })
  })
})

describe('calls', () => {
  it('lists anomalies with GET', async () => {
    const fetchMock = respond(200, [])
    vi.stubGlobal('fetch', fetchMock)
    await listAnomalies({ factory: 'BD', fromLocal: '', toLocal: '' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/hr/v1/anomalies?factory=BD')
    expect(init?.method).toBeUndefined()
  })

  it('posts the correction as JSON', async () => {
    const fetchMock = respond(200, { idempotentReplay: false })
    vi.stubGlobal('fetch', fetchMock)
    await submitCorrection(draft, 'c-1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/hr/v1/attendance/${ATTEMPT}/corrections`)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({ correctionId: 'c-1', direction: 'EXIT' })
  })

  it('posts the verification as JSON', async () => {
    const fetchMock = respond(200, { idempotentReplay: true })
    vi.stubGlobal('fetch', fetchMock)
    await submitVerification(ATTEMPT, 'SUPERVISOR_CONFIRMED')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/hr/v1/attempts/${ATTEMPT}/verify-manual`)
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ reason: 'SUPERVISOR_CONFIRMED' })
  })
})

describe('describeHrError', () => {
  it('explains the 409 codes of the attendance service', () => {
    expect(describeHrError(new ApiError(409, { error: 'ATTENDANCE_NOT_COUNTED' }))).toContain(
      'chưa được tính công',
    )
    expect(describeHrError(new ApiError(409, { error: 'CORRECTION_CONFLICT' }))).toContain('409')
    expect(
      describeHrError(new ApiError(409, { error: 'MANUAL_ATTENDANCE_NOT_VERIFIABLE' })),
    ).toContain('không xác minh được')
  })

  it('falls back to the shared messages for other errors', () => {
    expect(describeHrError(new ApiError(403, { error: 'FORBIDDEN' }))).toContain('403')
    expect(describeHrError(new ApiError(500, { error: 'secret stack' }))).not.toContain('secret')
    expect(describeHrError(new TypeError('failed to fetch'))).toContain('kết nối')
  })
})
