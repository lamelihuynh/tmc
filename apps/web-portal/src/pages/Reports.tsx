import { type FormEvent, useState } from 'react'
import { api, describeError } from '../lib/api'
import {
  type AttendanceReport,
  addDays,
  attendanceReportPath,
  csvFileName,
  fetchAttendanceCsv,
  validateDateRange,
  vietNamToday,
} from '../lib/reports'

/** Hands a downloaded file to the browser's save dialog. */
function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

const day = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/**
 * Attendance report per factory and day (FR-24, partial) with CSV export (FR-28). For supervisors
 * and HR within their factories. Reads the reporting read model; group and shift are not in the
 * attendance events, so the report cannot be split by them.
 */
export default function Reports() {
  const today = vietNamToday()
  const [factory, setFactory] = useState('BD')
  const [from, setFrom] = useState(addDays(today, -6))
  const [to, setTo] = useState(today)
  const [report, setReport] = useState<AttendanceReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const invalid = validateDateRange(from, to)

  const load = async (e: FormEvent) => {
    e.preventDefault()
    if (invalid) return
    setError(null)
    setBusy(true)
    try {
      setReport(await api<AttendanceReport>(attendanceReportPath(factory, from, to)))
    } catch (err) {
      setReport(null)
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = async () => {
    if (invalid) return
    setError(null)
    setBusy(true)
    try {
      saveBlob(await fetchAttendanceCsv(factory, from, to), csvFileName(factory, from, to))
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  const totals = report?.days.reduce(
    (sum, d) => ({ entries: sum.entries + d.entries, exits: sum.exits + d.exits }),
    { entries: 0, exits: 0 },
  )

  return (
    <>
      <h2>Báo cáo chấm công</h2>
      <form onSubmit={load}>
        <label>
          Nhà máy
          <select value={factory} onChange={(e) => setFactory(e.target.value)}>
            <option>BD</option>
            <option>LA</option>
          </select>
        </label>
        <label>
          Từ ngày
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Đến ngày
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" disabled={busy || invalid !== null}>
          Xem báo cáo
        </button>{' '}
        <button type="button" onClick={exportCsv} disabled={busy || invalid !== null}>
          Xuất CSV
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
      {report && totals && (
        <section aria-label="Kết quả báo cáo">
          <p>
            Nhà máy {report.factoryCode}, {day(report.from)} đến {day(report.to)}: {totals.entries}{' '}
            lượt vào, {totals.exits} lượt ra.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Số nhân viên có mặt</th>
                  <th>Lượt vào</th>
                  <th>Lượt ra</th>
                </tr>
              </thead>
              <tbody>
                {report.days.map((d) => (
                  <tr key={d.date}>
                    <td style={{ wordBreak: 'normal', whiteSpace: 'nowrap' }}>{day(d.date)}</td>
                    <td>{d.employeesPresent}</td>
                    <td>{d.entries}</td>
                    <td>{d.exits}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="hint">
        "Có mặt" là số nhân viên khác nhau có ít nhất một lượt vào trong ngày (giờ Việt Nam), đã áp
        dụng các hiệu chỉnh của HR. Chưa có báo cáo theo nhóm, ca, đi trễ, về sớm hay vắng mặt: sự
        kiện chấm công chưa mang thông tin nhóm, ca và lịch làm việc.
      </p>
      <p className="hint">
        Tối đa 62 ngày mỗi lần. Mỗi lần xuất CSV được ghi lại ở máy chủ (người xuất, nhà máy, khoảng
        thời gian).
      </p>
    </>
  )
}
