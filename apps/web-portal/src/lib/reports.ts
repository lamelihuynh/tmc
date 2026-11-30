// Attendance report (FR-24), CSV export (FR-28) and executive dashboard (FR-25) of the reporting
// service. Days are calendar days in Viet Nam (UTC+7), the same rule as the server.
import { apiBlob } from './api'

export interface DailyAttendance {
  date: string
  employeesPresent: number
  entries: number
  exits: number
}

export interface AttendanceReport {
  factoryCode: string
  from: string
  to: string
  days: DailyAttendance[]
}

export interface HourlyTraffic {
  hour: number
  entries: number
  exits: number
}

export interface FactoryDashboard {
  factoryCode: string
  employeesPresentToday: number
  entriesToday: number
  exitsToday: number
  insideNow: number
  fraudAlertsInPeriod: number
  hourlyTraffic: HourlyTraffic[]
}

export interface Dashboard {
  today: string
  from: string
  to: string
  factories: FactoryDashboard[]
}

/** The server refuses longer periods (ReportPeriod.MAX_DAYS). */
export const MAX_REPORT_DAYS = 62

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000
const VIET_NAM_OFFSET_MS = 7 * 60 * 60 * 1000

/** Today's date in Viet Nam as yyyy-MM-dd, whatever the browser's time zone. */
export function vietNamToday(now: Date = new Date()): string {
  return new Date(now.getTime() + VIET_NAM_OFFSET_MS).toISOString().slice(0, 10)
}

/** The ISO date `days` days after `date` (before it when negative). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

function parseDay(value: string): number | null {
  if (!ISO_DATE.test(value)) return null
  const time = Date.parse(`${value}T00:00:00Z`)
  // Date.parse rolls 2026-02-30 over to March: accept only dates that print back unchanged
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null
  return time
}

/** Why the period cannot be requested, or null when it can. */
export function validateDateRange(from: string, to: string): string | null {
  const start = parseDay(from)
  const end = parseDay(to)
  if (start === null || end === null) return 'Hãy chọn đủ ngày bắt đầu và ngày kết thúc.'
  if (end < start) return 'Ngày kết thúc phải từ ngày bắt đầu trở đi.'
  const days = Math.round((end - start) / DAY_MS) + 1
  if (days > MAX_REPORT_DAYS) return `Khoảng thời gian tối đa là ${MAX_REPORT_DAYS} ngày.`
  return null
}

function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString()
}

export function attendanceReportPath(factory: string, from: string, to: string): string {
  return `/reports/v1/attendance?${query({ factory, from, to })}`
}

export function attendanceCsvPath(factory: string, from: string, to: string): string {
  return `/reports/v1/attendance.csv?${query({ factory, from, to })}`
}

export function dashboardPath(from: string, to: string): string {
  return `/reports/v1/dashboard?${query({ from, to })}`
}

export function csvFileName(factory: string, from: string, to: string): string {
  return `attendance-${factory.replace(/[^A-Za-z0-9_-]/g, '_')}-${from}_${to}.csv`
}

/**
 * Downloads the CSV export with the caller's token in the Authorization header. The URL carries
 * only the filter, never the token, so nothing secret ends up in history or server logs.
 */
export function fetchAttendanceCsv(factory: string, from: string, to: string): Promise<Blob> {
  return apiBlob(attendanceCsvPath(factory, from, to), { headers: { Accept: 'text/csv' } })
}

/**
 * Bar lengths for a chart `size` units long: the largest value fills it, zero stays empty, and a
 * small non-zero value keeps one unit so it stays visible.
 */
export function scaleBars(values: number[], size: number): number[] {
  const max = Math.max(0, ...values)
  if (max === 0) return values.map(() => 0)
  return values.map((v) => (v <= 0 ? 0 : Math.max(1, Math.round((v / max) * size))))
}

/** The busiest hour of the day, or null when nobody passed. */
export function peakHour(hours: HourlyTraffic[]): HourlyTraffic | null {
  let peak: HourlyTraffic | null = null
  for (const h of hours) {
    if (h.entries + h.exits > 0 && (!peak || h.entries + h.exits > peak.entries + peak.exits)) {
      peak = h
    }
  }
  return peak
}
