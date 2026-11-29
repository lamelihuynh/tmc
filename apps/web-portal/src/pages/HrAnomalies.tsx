import { type FormEvent, useState } from 'react'
import {
  type AnomalyView,
  CORRECTION_REASONS,
  DIRECTIONS,
  DIRECTION_TEXT,
  type Direction,
  FACTORIES,
  OTHER_REASON,
  type PendingCorrection,
  type ReasonOption,
  VERIFICATION_REASONS,
  describeAnomaly,
  describeHrError,
  formatTime,
  listAnomalies,
  pendingCorrectionFor,
  resolveReason,
  submitCorrection,
  submitVerification,
  validateCorrection,
  validateFilter,
  validateVerification,
} from '../lib/hrAttendance'

type Mode = 'correct' | 'verify' | null
interface Message {
  ok: boolean
  text: string
}

/** Suggested reason codes plus a typed code; the server only checks the UPPER_SNAKE_CASE shape. */
function ReasonPicker(props: {
  options: ReasonOption[]
  choice: string
  custom: string
  onChoice: (value: string) => void
  onCustom: (value: string) => void
}) {
  return (
    <>
      <label>
        Lý do
        <select value={props.choice} onChange={(e) => props.onChoice(e.target.value)}>
          {props.options.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label} ({o.code})
            </option>
          ))}
          <option value={OTHER_REASON}>Mã khác...</option>
        </select>
      </label>
      {props.choice === OTHER_REASON && (
        <label>
          Mã lý do
          <input
            required
            placeholder="VD: BADGE_FORGOTTEN"
            value={props.custom}
            onChange={(e) => props.onCustom(e.target.value)}
          />
        </label>
      )}
    </>
  )
}

/**
 * HR reconciliation of attendance (UC-09, FR-26, FR-20). Lists offline anomalies, which are never
 * counted until HR resolves them, and lets HR correct a counted pass or verify a manual gate opening
 * by its attempt id. The reason is a code, never free text, so no personal data reaches the audit.
 */
export default function HrAnomalies() {
  const [factory, setFactory] = useState('')
  const [fromLocal, setFromLocal] = useState('')
  const [toLocal, setToLocal] = useState('')
  const [rows, setRows] = useState<AnomalyView[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  const [attemptId, setAttemptId] = useState('')
  const [mode, setMode] = useState<Mode>(null)
  const [direction, setDirection] = useState<Direction>('ENTRY')
  const [scannedAtLocal, setScannedAtLocal] = useState('')
  const [correctChoice, setCorrectChoice] = useState(CORRECTION_REASONS[0].code)
  const [correctCustom, setCorrectCustom] = useState('')
  const [verifyChoice, setVerifyChoice] = useState(VERIFICATION_REASONS[0].code)
  const [verifyCustom, setVerifyCustom] = useState('')
  const [pending, setPending] = useState<PendingCorrection | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)

  const filter = { factory, fromLocal, toLocal }

  const load = async () => {
    const invalid = validateFilter(filter)
    if (invalid) {
      setListError(invalid)
      return
    }
    setListError(null)
    try {
      setRows(await listAnomalies(filter))
    } catch (e) {
      setRows(null)
      setListError(describeHrError(e))
    }
  }

  /** Keeps the list in step after a change, when HR has already loaded it. */
  const reloadIfShown = async () => {
    if (rows !== null) await load()
  }

  const open = (next: Mode) => {
    setMode(next)
    setMessage(null)
  }

  const correct = async (e: FormEvent) => {
    e.preventDefault()
    const draft = {
      attemptId: attemptId.trim(),
      direction,
      scannedAtLocal,
      reason: resolveReason(correctChoice, correctCustom),
    }
    const invalid = validateCorrection(draft)
    if (invalid) {
      setMessage({ ok: false, text: invalid })
      return
    }
    // same content keeps the same key, so a retry after a lost answer is not counted twice
    const key = pendingCorrectionFor(draft, pending)
    setPending(key)
    setBusy(true)
    setMessage(null)
    try {
      const view = await submitCorrection(draft, key.correctionId)
      const c = view.correction
      setMessage({
        ok: true,
        text:
          `${view.idempotentReplay ? 'Hiệu chỉnh này đã được lưu trước đó' : 'Đã lưu hiệu chỉnh'}: ` +
          `lần ${c.revision}, ${DIRECTION_TEXT[c.previousDirection]} ${formatTime(c.previousScannedAt)}` +
          ` -> ${DIRECTION_TEXT[c.direction]} ${formatTime(c.scannedAt)} (${c.reason}).`,
      })
      setPending(null)
      setMode(null)
      await reloadIfShown()
    } catch (err) {
      setMessage({ ok: false, text: describeHrError(err) })
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: FormEvent) => {
    e.preventDefault()
    const id = attemptId.trim()
    const reason = resolveReason(verifyChoice, verifyCustom)
    const invalid = validateVerification(id, reason)
    if (invalid) {
      setMessage({ ok: false, text: invalid })
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const result = await submitVerification(id, reason)
      setMessage({
        ok: true,
        text:
          `${result.idempotentReplay ? 'Lượt này đã được xác minh trước đó' : 'Đã xác minh lượt mở tay'}` +
          ` lúc ${formatTime(result.verifiedAt)} (${result.reason}). Lượt được tính công.`,
      })
      setMode(null)
      await reloadIfShown()
    } catch (err) {
      setMessage({ ok: false, text: describeHrError(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>Bất thường chấm công offline</h2>
      <p className="hint">
        Lượt quét khi kiosk mất mạng bị gắn cờ bất thường sẽ không được tính công cho tới khi HR xử
        lý.
      </p>
      <label>
        Nhà máy
        <select value={factory} onChange={(e) => setFactory(e.target.value)}>
          <option value="">Tất cả</option>
          {FACTORIES.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <label>
        Từ
        <input
          type="datetime-local"
          value={fromLocal}
          onChange={(e) => setFromLocal(e.target.value)}
        />
      </label>
      <label>
        Đến
        <input type="datetime-local" value={toLocal} onChange={(e) => setToLocal(e.target.value)} />
      </label>
      <button onClick={load}>Tải</button>
      {listError && (
        <p role="alert" className="error">
          {listError}
        </p>
      )}
      {rows && rows.length === 0 && <p>Không có lượt bất thường nào trong khoảng này.</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Giờ quét</th>
              <th>Mã lượt</th>
              <th>Nhân viên</th>
              <th>Nhà máy / cổng</th>
              <th>Chiều</th>
              <th>Bất thường</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.attemptId}>
                <td>{formatTime(r.scannedAt)}</td>
                <td>{r.attemptId}</td>
                <td>{r.employeeUuid ?? '-'}</td>
                <td>
                  {r.factoryCode} / {r.gateId}
                </td>
                <td>{r.direction ? DIRECTION_TEXT[r.direction] : '-'}</td>
                <td>
                  <strong>{r.anomaly}</strong>
                  <br />
                  {describeAnomaly(r.anomaly)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Hiệu chỉnh và xác minh theo mã lượt</h2>
      <p className="hint">
        Hiệu chỉnh áp dụng cho lượt đã tính công; xác minh mở tay áp dụng cho lượt bảo vệ mở cổng
        thủ công (mã lượt có trong kết quả mở cổng). Lượt bất thường ở bảng trên chưa xử lý được
        bằng hai thao tác này.
      </p>
      <label>
        Mã lượt (UUID)
        <input value={attemptId} onChange={(e) => setAttemptId(e.target.value)} />
      </label>
      <button type="button" onClick={() => open('correct')} disabled={busy}>
        Hiệu chỉnh
      </button>{' '}
      <button type="button" onClick={() => open('verify')} disabled={busy}>
        Xác minh mở tay
      </button>
      {mode === 'correct' && (
        <form onSubmit={correct}>
          <h3>Hiệu chỉnh lượt</h3>
          <label>
            Chiều đúng
            <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)}>
              {DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {DIRECTION_TEXT[d]} ({d})
                </option>
              ))}
            </select>
          </label>
          <label>
            Giờ quét đúng
            <input
              type="datetime-local"
              required
              value={scannedAtLocal}
              onChange={(e) => setScannedAtLocal(e.target.value)}
            />
          </label>
          <ReasonPicker
            options={CORRECTION_REASONS}
            choice={correctChoice}
            custom={correctCustom}
            onChoice={setCorrectChoice}
            onCustom={setCorrectCustom}
          />
          <button type="submit" disabled={busy}>
            Lưu hiệu chỉnh
          </button>{' '}
          <button type="button" onClick={() => setMode(null)}>
            Hủy
          </button>
        </form>
      )}
      {mode === 'verify' && (
        <form onSubmit={verify}>
          <h3>Xác minh lượt mở tay</h3>
          <p className="hint">
            Chỉ xác minh khi đã xác nhận danh tính nhân viên. Thao tác không mở cổng lần nữa.
          </p>
          <ReasonPicker
            options={VERIFICATION_REASONS}
            choice={verifyChoice}
            custom={verifyCustom}
            onChoice={setVerifyChoice}
            onCustom={setVerifyCustom}
          />
          <button type="submit" disabled={busy}>
            Xác minh
          </button>{' '}
          <button type="button" onClick={() => setMode(null)}>
            Hủy
          </button>
        </form>
      )}
      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={message.ok ? 'ok' : 'error'}>
          {message.text}
        </p>
      )}
    </>
  )
}
