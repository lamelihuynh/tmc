import { type CSSProperties, type FormEvent, useEffect, useState } from 'react'
import { api, describeError } from '../lib/api'
import {
  type Dashboard,
  type FactoryDashboard,
  type HourlyTraffic,
  addDays,
  dashboardPath,
  peakHour,
  scaleBars,
  validateDateRange,
  vietNamToday,
} from '../lib/reports'

const ENTRY_COLOR = '#0b57d0'
const EXIT_COLOR = '#e8710a'

const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
  gap: 8,
  margin: '8px 0',
}
const card: CSSProperties = {
  background: '#fff',
  border: '1px solid #d9dde3',
  borderRadius: 6,
  padding: '8px 12px',
}
const cardValue: CSSProperties = { fontSize: '1.5rem', fontWeight: 600, display: 'block' }
const cardLabel: CSSProperties = { fontSize: '0.85rem', color: '#5b6573' }
const factoryBox: CSSProperties = {
  border: '1px solid #d9dde3',
  borderRadius: 6,
  padding: 12,
  margin: '12px 0',
}
const swatch = (color: string): CSSProperties => ({
  display: 'inline-block',
  width: 10,
  height: 10,
  background: color,
  marginRight: 4,
})

function Card({ label, value }: { label: string; value: number }) {
  return (
    <div style={card}>
      <span style={cardValue}>{value}</span>
      <span style={cardLabel}>{label}</span>
    </div>
  )
}

const CHART_HEIGHT = 80
const SLOT = 20

/** Entries and exits per hour as stacked bars, drawn as SVG that shrinks with the page. */
function TrafficChart({ factory, hours }: { factory: string; hours: HourlyTraffic[] }) {
  const totals = scaleBars(
    hours.map((h) => h.entries + h.exits),
    CHART_HEIGHT,
  )
  return (
    <svg
      viewBox={`0 0 ${hours.length * SLOT} ${CHART_HEIGHT + 16}`}
      role="img"
      aria-label={`Lưu lượng ra vào theo giờ hôm nay tại nhà máy ${factory}`}
      style={{ width: '100%', maxWidth: 720, height: 'auto', display: 'block' }}
    >
      <line x1={0} y1={CHART_HEIGHT} x2={hours.length * SLOT} y2={CHART_HEIGHT} stroke="#d9dde3" />
      {hours.map((h, i) => {
        const total = h.entries + h.exits
        const height = totals[i]
        const entryHeight = total === 0 ? 0 : (height * h.entries) / total
        const x = i * SLOT + 3
        return (
          <g key={h.hour}>
            <title>{`${h.hour} giờ: ${h.entries} lượt vào, ${h.exits} lượt ra`}</title>
            <rect
              x={x}
              y={CHART_HEIGHT - entryHeight}
              width={SLOT - 6}
              height={entryHeight}
              fill={ENTRY_COLOR}
            />
            <rect
              x={x}
              y={CHART_HEIGHT - height}
              width={SLOT - 6}
              height={height - entryHeight}
              fill={EXIT_COLOR}
            />
            {h.hour % 3 === 0 && (
              <text x={i * SLOT + SLOT / 2} y={CHART_HEIGHT + 12} fontSize={9} textAnchor="middle">
                {h.hour}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function Factory({ factory }: { factory: FactoryDashboard }) {
  const peak = peakHour(factory.hourlyTraffic)
  return (
    <section style={factoryBox} aria-label={`Nhà máy ${factory.factoryCode}`}>
      <h3 style={{ margin: 0 }}>Nhà máy {factory.factoryCode}</h3>
      <div style={grid}>
        <Card label="Có mặt hôm nay" value={factory.employeesPresentToday} />
        <Card label="Đang ở trong" value={factory.insideNow} />
        <Card label="Lượt vào hôm nay" value={factory.entriesToday} />
        <Card label="Lượt ra hôm nay" value={factory.exitsToday} />
        <Card label="Cảnh báo trong kỳ" value={factory.fraudAlertsInPeriod} />
      </div>
      <h4 style={{ margin: '8px 0 4px' }}>Lưu lượng ra vào theo giờ (hôm nay)</h4>
      <TrafficChart factory={factory.factoryCode} hours={factory.hourlyTraffic} />
      <p className="hint">
        <span style={swatch(ENTRY_COLOR)} />
        Lượt vào <span style={{ ...swatch(EXIT_COLOR), marginLeft: 12 }} />
        Lượt ra.{' '}
        {peak
          ? `Cao điểm: ${peak.hour} giờ (${peak.entries} vào, ${peak.exits} ra).`
          : 'Hôm nay chưa có lượt ra vào.'}
      </p>
    </section>
  )
}

/**
 * Executive overview (FR-25): counts per factory and today's gate traffic. Aggregates only; the
 * endpoint returns no employee identifier (UC-10 1.3). Attendance rate and lateness are not shown:
 * they need a roster and shift times, which the attendance events do not carry.
 */
export default function ExecutiveDashboard() {
  const today = vietNamToday()
  const [from, setFrom] = useState(addDays(today, -6))
  const [to, setTo] = useState(today)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [error, setError] = useState<string | null>(null)

  const invalid = validateDateRange(from, to)

  const load = async (start: string, end: string) => {
    setError(null)
    try {
      setDashboard(await api<Dashboard>(dashboardPath(start, end)))
    } catch (err) {
      setDashboard(null)
      setError(describeError(err))
    }
  }

  useEffect(() => {
    const now = vietNamToday()
    void load(addDays(now, -6), now)
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!invalid) void load(from, to)
  }

  return (
    <>
      <h2>Tổng quan cho lãnh đạo</h2>
      <form onSubmit={submit}>
        <label>
          Cảnh báo từ ngày
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Đến ngày
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" disabled={invalid !== null}>
          Tải lại
        </button>
      </form>
      {invalid && (
        <p role="alert" className="error">
          {invalid}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {dashboard && dashboard.factories.length === 0 && <p>Chưa có dữ liệu chấm công.</p>}
      {dashboard?.factories.map((f) => <Factory key={f.factoryCode} factory={f} />)}
      <p className="hint">
        Chỉ có số liệu tổng hợp, không có thông tin từng nhân viên. "Đang ở trong" là số người có
        lượt quét gần nhất là lượt vào. Chưa có tỷ lệ có mặt, đi trễ và số liệu theo nhóm, ca: sự
        kiện chấm công chưa mang thông tin nhóm, ca và lịch làm việc.
      </p>
      <p className="hint">
        Dữ liệu có thể trễ vài giây so với cổng vì báo cáo được cập nhật bất đồng bộ (ADR-10).
      </p>
    </>
  )
}
