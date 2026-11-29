import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import {
  type DeadlineResponse,
  canResend,
  describeResendError,
  fetchDeadline,
  formatCountdown,
  formatDeadline,
  formatPeriod,
  parseDeadline,
  resend,
  shortId,
} from './hrSync'

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function respond(status: number, body: unknown) {
  return vi.fn<Fetch>(
    async () => new Response(body === null ? '' : JSON.stringify(body), { status }),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const november: DeadlineResponse = {
  period: '2026-11',
  deadline: '2026-12-01T05:00:00Z',
  level: 'WARNING',
  outstanding: { PENDING: 0, IN_PROGRESS: 0, FAILED: 1, RETRY_PENDING: 0, UNKNOWN: 2 },
  outstandingTotal: 3,
}

describe('formatCountdown', () => {
  const deadline = new Date('2026-12-01T05:00:00Z')

  it('shows days, hours, minutes and seconds left', () => {
    const now = new Date(deadline.getTime() - ((2 * 24 + 3) * 3600 + 15 * 60 + 20) * 1000)
    expect(formatCountdown(deadline, now)).toBe('còn 2 ngày 03:15:20')
  })

  it('leaves the days out on the last day', () => {
    expect(formatCountdown(deadline, new Date('2026-12-01T04:59:59Z'))).toBe('còn 00:00:01')
  })

  it('rounds down so it never claims more time than is left', () => {
    expect(formatCountdown(deadline, new Date('2026-12-01T04:59:58.200Z'))).toBe('còn 00:00:01')
  })

  it('counts the time past the deadline once it has passed', () => {
    expect(formatCountdown(deadline, deadline)).toBe('quá hạn 00:00:00')
    expect(formatCountdown(deadline, new Date('2026-12-02T06:05:00Z'))).toBe(
      'quá hạn 1 ngày 01:05:00',
    )
  })
})

describe('parseDeadline', () => {
  it('keeps only the statuses with outstanding rows, in a fixed order', () => {
    const d = parseDeadline(november)
    expect(d.deadline.toISOString()).toBe('2026-12-01T05:00:00.000Z')
    expect(d.outstanding).toEqual([
      { status: 'FAILED', count: 1 },
      { status: 'UNKNOWN', count: 2 },
    ])
    expect(d.outstandingTotal).toBe(3)
  })

  it('refuses a deadline that is not a date and an unknown level', () => {
    expect(() => parseDeadline({ ...november, deadline: 'soon' })).toThrow()
    expect(() => parseDeadline({ ...november, level: 'LATE' as never })).toThrow()
  })
})

describe('formatting', () => {
  it('shows the deadline in Vietnam time', () => {
    const text = formatDeadline(new Date('2026-12-01T05:00:00Z'))
    expect(text).toContain('12:00')
    expect(text).toContain('1/12/2026')
  })

  it('names the period in Vietnamese', () => {
    expect(formatPeriod('2026-11')).toBe('tháng 11/2026')
    expect(formatPeriod('odd')).toBe('odd')
  })

  it('shortens an event ID to its first block', () => {
    expect(shortId('0192a1c0-0000-7000-8000-00000000a001')).toBe('0192a1c0')
  })
})

describe('resend', () => {
  it('is offered only for rows hr-integration can resend', () => {
    expect(canResend('FAILED')).toBe(true)
    expect(canResend('UNKNOWN')).toBe(true)
    expect(canResend('RETRY_PENDING')).toBe(true)
    expect(canResend('SYNCED')).toBe(false)
    expect(canResend('IN_PROGRESS')).toBe(false)
    expect(canResend('PENDING')).toBe(false)
  })

  it('posts to the retry endpoint of the row', async () => {
    const fetch = respond(200, { eventId: 'abc', status: 'SYNCED' })
    vi.stubGlobal('fetch', fetch)

    const row = await resend('abc')

    expect(fetch.mock.calls[0][0]).toBe('/admin/v1/hr-sync/abc/retry')
    expect((fetch.mock.calls[0][1] as RequestInit).method).toBe('POST')
    expect(row.status).toBe('SYNCED')
  })

  it('explains a 404 and a 409 in plain language', () => {
    expect(describeResendError(new ApiError(404, null))).toContain('404')
    expect(describeResendError(new ApiError(409, { status: 'SYNCED' }))).toContain('409')
    expect(describeResendError(new ApiError(403, null))).toContain('403')
  })
})

describe('fetchDeadline', () => {
  it('reads and parses the deadline endpoint', async () => {
    const fetch = respond(200, november)
    vi.stubGlobal('fetch', fetch)

    const d = await fetchDeadline()

    expect(fetch.mock.calls[0][0]).toBe('/admin/v1/hr-sync/deadline')
    expect(d.level).toBe('WARNING')
    expect(d.deadline).toBeInstanceOf(Date)
  })
})
