import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setUnauthenticatedHandler } from './api'
import {
  addDays,
  attendanceReportPath,
  csvFileName,
  dashboardPath,
  fetchAttendanceCsv,
  peakHour,
  scaleBars,
  validateDateRange,
  vietNamToday,
} from './reports'
import { type Session, loadSession, saveSession } from './session'

/** sessionStorage and localStorage stand-ins: the tests run in node, without a DOM. */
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

const session: Session = {
  username: 'hr1',
  subject: '0192a1c0-0000-7000-8000-00000000a003',
  roles: ['HR_STAFF'],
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

describe('vietNamToday', () => {
  it('moves to the next day at 17:00 UTC, which is midnight in Viet Nam', () => {
    expect(vietNamToday(new Date('2026-11-09T16:59:59Z'))).toBe('2026-11-09')
    expect(vietNamToday(new Date('2026-11-09T17:00:00Z'))).toBe('2026-11-10')
  })
})

describe('addDays', () => {
  it('crosses month and year ends', () => {
    expect(addDays('2026-11-10', -6)).toBe('2026-11-04')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})

describe('validateDateRange', () => {
  it('accepts one day and the longest period', () => {
    expect(validateDateRange('2026-11-09', '2026-11-09')).toBeNull()
    expect(validateDateRange('2026-11-01', '2027-01-01')).toBeNull() // 62 days
  })

  it('refuses a period longer than 62 days', () => {
    expect(validateDateRange('2026-11-01', '2027-01-02')).toContain('62')
  })

  it('refuses an end before the start', () => {
    expect(validateDateRange('2026-11-10', '2026-11-09')).toContain('kết thúc')
  })

  it('refuses missing or impossible dates', () => {
    expect(validateDateRange('', '2026-11-09')).not.toBeNull()
    expect(validateDateRange('2026-02-30', '2026-03-01')).not.toBeNull()
    expect(validateDateRange('09/11/2026', '2026-11-10')).not.toBeNull()
  })
})

describe('report paths', () => {
  it('encode the filter', () => {
    expect(attendanceReportPath('B D&x', '2026-11-09', '2026-11-10')).toBe(
      '/reports/v1/attendance?factory=B+D%26x&from=2026-11-09&to=2026-11-10',
    )
    expect(dashboardPath('2026-11-04', '2026-11-10')).toBe(
      '/reports/v1/dashboard?from=2026-11-04&to=2026-11-10',
    )
  })

  it('name the downloaded file without unsafe characters', () => {
    expect(csvFileName('BD', '2026-11-09', '2026-11-10')).toBe(
      'attendance-BD-2026-11-09_2026-11-10.csv',
    )
    expect(csvFileName('../x', '2026-11-09', '2026-11-10')).toBe(
      'attendance-___x-2026-11-09_2026-11-10.csv',
    )
  })
})

describe('fetchAttendanceCsv', () => {
  it('sends the token in the Authorization header and never in the URL', async () => {
    saveSession(session)
    const fetchMock = vi.fn<Fetch>(
      async () => new Response('date,factory\r\n', { headers: { 'Content-Type': 'text/csv' } }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const blob = await fetchAttendanceCsv('BD', '2026-11-09', '2026-11-10')

    expect(await blob.text()).toBe('date,factory\r\n')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/reports/v1/attendance.csv?factory=BD&from=2026-11-09&to=2026-11-10')
    expect(String(url)).not.toContain(session.accessToken)
    const headers = init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer header.payload.signature')
    expect(headers.Accept).toBe('text/csv')
    expect(headers).not.toHaveProperty('X-Roles')
  })

  it('reports a refusal as an ApiError', async () => {
    saveSession(session)
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async () => new Response('{"error":"FORBIDDEN"}', { status: 403 })),
    )

    await expect(fetchAttendanceCsv('LA', '2026-11-09', '2026-11-10')).rejects.toMatchObject({
      status: 403,
    })
    await expect(fetchAttendanceCsv('LA', '2026-11-09', '2026-11-10')).rejects.toBeInstanceOf(
      ApiError,
    )
  })

  it('ends the session when the service answers 401', async () => {
    saveSession(session)
    const signedOut = vi.fn()
    setUnauthenticatedHandler(signedOut)
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async () => new Response('', { status: 401 })),
    )

    await expect(fetchAttendanceCsv('BD', '2026-11-09', '2026-11-10')).rejects.toMatchObject({
      status: 401,
    })
    expect(signedOut).toHaveBeenCalledOnce()
    expect(loadSession()).toBeNull()
  })
})

describe('scaleBars', () => {
  it('fills the chart with the largest value and keeps the proportions', () => {
    expect(scaleBars([0, 50, 100, 25], 80)).toEqual([0, 40, 80, 20])
  })

  it('keeps a small non-zero value visible', () => {
    expect(scaleBars([1, 1000], 80)).toEqual([1, 80])
  })

  it('draws nothing when there is no traffic', () => {
    expect(scaleBars([0, 0, 0], 80)).toEqual([0, 0, 0])
    expect(scaleBars([], 80)).toEqual([])
  })
})

describe('peakHour', () => {
  it('finds the busiest hour, the earliest one on a tie', () => {
    const hours = [
      { hour: 6, entries: 10, exits: 0 },
      { hour: 7, entries: 30, exits: 2 },
      { hour: 17, entries: 2, exits: 30 },
    ]
    expect(peakHour(hours)?.hour).toBe(7)
  })

  it('is null on a day without traffic', () => {
    expect(peakHour([{ hour: 0, entries: 0, exits: 0 }])).toBeNull()
  })
})
