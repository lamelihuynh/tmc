import { type FormEvent, useState } from 'react'
import { describeError } from '../lib/api'
import {
  type AuditEntry,
  type AuditForm,
  type ChainVerification,
  EMPTY_AUDIT_FORM,
  chainMessage,
  compactDetails,
  exportAuditCsv,
  exportFileName,
  newestFirst,
  searchAudit,
  verifyAuditChain,
} from '../lib/audit'

const time = (iso: string) => new Date(iso).toLocaleString('vi-VN')

/** Hands a downloaded file to the browser without putting anything (the token least of all) in a URL. */
function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // revoking in the same tick can cancel the download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Audit log for the System Administrator (UC-11, FR-27, AC-05). Search, CSV export and the hash chain
 * check are each recorded in the log by the server, and other roles get 403 (also recorded).
 */
export default function AdminAudit() {
  const [form, setForm] = useState<AuditForm>(EMPTY_AUDIT_FORM)
  const [rows, setRows] = useState<AuditEntry[] | null>(null)
  const [chain, setChain] = useState<ChainVerification | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const field = (key: keyof AuditForm) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  })

  const run = async (work: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await work()
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  const search = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      setRows(null)
      setRows(newestFirst(await searchAudit(form)))
    })
  }

  const verify = () =>
    run(async () => {
      setChain(null)
      setChain(await verifyAuditChain())
    })

  const download = () => run(async () => saveBlob(await exportAuditCsv(form), exportFileName()))

  return (
    <>
      <h2>Nhật ký kiểm toán</h2>
      <form onSubmit={search}>
        <label>
          Từ
          <input type="datetime-local" {...field('from')} />
        </label>
        <label>
          Đến
          <input type="datetime-local" {...field('to')} />
        </label>
        <label>
          Hành động
          <input placeholder="VD: MANUAL_OPEN_REQUESTED" {...field('action')} />
        </label>
        <label>
          Người thực hiện
          <input placeholder="UUID" {...field('actor')} />
        </label>
        <label>
          Đối tượng
          <input placeholder="VD: mã cổng, thiết bị" {...field('target')} />
        </label>
        <div>
          <button type="submit" disabled={busy}>
            Tìm
          </button>{' '}
          <button type="button" onClick={download} disabled={busy}>
            Xuất CSV
          </button>{' '}
          <button type="button" onClick={verify} disabled={busy}>
            Kiểm tra chuỗi băm
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {chain && (
        <p role="status" className={chain.valid ? 'status-box ok' : 'status-box error'}>
          <strong>{chainMessage(chain)}</strong>
        </p>
      )}
      {rows && (
        <>
          <p>Kết quả: {rows.length} bản ghi (mới nhất trước, tối đa 500).</p>
          {rows.length > 0 && (
            <table>
              <thead>
                <tr>
                  <th>Lúc</th>
                  <th>Nguồn</th>
                  <th>Hành động</th>
                  <th>Người thực hiện</th>
                  <th>Đối tượng</th>
                  <th>Chi tiết</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.entryId}>
                    <td>{time(r.occurredAt)}</td>
                    <td>{r.source ?? ''}</td>
                    <td>{r.action}</td>
                    <td>{r.actor ?? ''}</td>
                    <td>{r.target ?? ''}</td>
                    <td>{compactDetails(r.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <p className="hint">
        Mỗi lần tìm, xuất CSV (tối đa 5000 bản ghi) hay kiểm tra chuỗi băm đều được ghi lại vào nhật
        ký. Nhật ký chỉ được thêm, không thể sửa hay xóa (NFR-02).
      </p>
    </>
  )
}
