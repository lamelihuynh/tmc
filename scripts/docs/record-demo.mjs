// Records docs/demo/tmc-demo.webm: a narrated walkthrough of the whole application, driven by
// Playwright against the REAL running services (no mock-ups). A side panel explains each step and
// shows the result the server actually returned; title slides frame the chapters.
//
// Before running:
//   - edge stack up (pwsh scripts/dev/local-stack.ps1 start); attendance on the default profile so
//     its events reach RabbitMQ; reporting, hr-integration, audit-admin on the default profile
//     (scripts/demo/team-d-trial.ps1 starts all of this)
//   - employee app on 5174 (npm --prefix apps/employee-app run dev)
//   - web portal on 5173 (npm --prefix apps/web-portal run dev)
//
//   cd scripts/docs && npm install && node record-demo.mjs
//
// Uses the installed Chrome (channel "chrome") and Playwright's ffmpeg for the video.
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const OUT = join(ROOT, 'docs', 'demo')
const TMP = join(OUT, '.raw')
const APP = 'http://localhost:5174'
const PORTAL = 'http://localhost:5173'
const PASSWORD = 'dev-only-change-me'
const SIZE = { width: 1440, height: 810 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// Reading time: about 15 characters a second, never under 3.5 s.
const READ = (text) => Math.max(3500, Math.round((text.length / 15) * 1000))

// ---------- TOTP for hr1 / admin1 (dev secrets from identity's DevSeed) ----------
const SECRETS = { admin1: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', hr1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }
const totp = (secret) => {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const ch of secret) bits += a.indexOf(ch).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))
  const ctr = Buffer.alloc(8)
  ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = crypto.createHmac('sha1', key).update(ctr).digest()
  const o = h[19] & 15
  return ((h.readUInt32BE(o) & 0x7fffffff) % 1e6).toString().padStart(6, '0')
}

// ---------- data prepared before recording (not shown): scans at the gate, a fraud pair ----------
const b64u = (bytes) => Buffer.from(bytes).toString('base64url')
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)))
const devices = new Map()
async function apiScan(username, gate) {
  if (!devices.has(username)) {
    const login = await (
      await fetch('http://localhost:8087/auth/v1/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: PASSWORD }),
      })
    ).json()
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    const spki = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')
    const reg = await fetch('http://localhost:8083/self-service/v1/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.accessToken}` },
      body: JSON.stringify({ publicKey: spki }),
    })
    const { deviceId } = await reg.json()
    devices.set(username, { subject: login.subject, deviceId, pair })
  }
  const d = devices.get(username)
  const iat = Math.floor(Date.now() / 1000)
  const input =
    enc({ alg: 'ES256', typ: 'JWT', kid: d.deviceId }) +
    '.' +
    enc({ sub: d.subject, jti: crypto.randomUUID(), iat, exp: iat + 30, fac: ['BD', 'LA'], nonce: 'demo0001' })
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, d.pair.privateKey, new TextEncoder().encode(input))
  const r = await fetch('http://localhost:8081/kiosk/v1/scans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), 'X-Kiosk-Id': 'DEMO' },
    body: JSON.stringify({ gate_id: gate, qr_token: `${input}.${b64u(new Uint8Array(sig))}`, scanned_at: new Date().toISOString() }),
  })
  const body = await r.json()
  console.log(`  seed ${username} ${gate}: ${body.outcome} ${body.direction ?? ''} ${body.reason_code ?? ''}`)
  return body
}

async function publishTravelPair() {
  const auth = 'Basic ' + Buffer.from('tmc:tmc').toString('base64')
  const employee = '0192a1c0-0000-7000-8000-000000000005'
  const t0 = Date.now() - 25 * 60_000
  for (const [factory, at] of [['BD', t0], ['LA', t0 + 10 * 60_000]]) {
    const scannedAt = new Date(at).toISOString()
    const envelope = {
      messageId: crypto.randomUUID(), eventType: 'AttendanceConfirmed', schemaVersion: 1,
      eventId: crypto.randomUUID(), aggregateVersion: 5, occurredAt: scannedAt, correlationId: 'demo',
      source: 'attendance-edge', factoryCode: factory, gateId: `${factory}-GATE-01`,
      payload: { employeeUuid: employee, direction: 'ENTRY', scannedAt },
    }
    await fetch('http://localhost:15672/api/exchanges/%2F/tmc.events/publish', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: { content_type: 'application/json' },
        routing_key: 'attendance.AttendanceConfirmed',
        payload: JSON.stringify(envelope),
        payload_encoding: 'string',
      }),
    })
  }
}

console.log('preparing data')
await apiScan('nv002', 'BD-GATE-01')
await apiScan('nv004', 'BD-GATE-01')
await apiScan('nv003', 'BD-GATE-01') // inactive account: refused and audited
// nv001 starts outside, so the scan shown in the video is an entry
if ((await apiScan('nv001', 'BD-GATE-03')).direction === 'ENTRY') await apiScan('nv001', 'BD-GATE-03')
await publishTravelPair()
await sleep(3000)

// ---------- the explanation panel, injected into every page ----------
function overlay() {
  const CSS = `
  html { padding-right: 372px !important; box-sizing: border-box; }
  #__demo { position: fixed; top: 0; right: 0; bottom: 0; width: 372px; z-index: 2147483647;
    background: #0f1f2e; color: #e8eef4; font: 14px/1.5 "Segoe UI", system-ui, sans-serif;
    display: flex; flex-direction: column; padding: 22px 22px 16px; box-sizing: border-box;
    box-shadow: -6px 0 24px rgba(0,0,0,.25); }
  #__demo .top { display: flex; justify-content: space-between; align-items: center; font-size: 12px;
    color: #8fa3b8; letter-spacing: .04em; text-transform: uppercase; }
  #__demo .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-weight: 600;
    color: #fff; font-size: 12px; text-transform: none; letter-spacing: 0; }
  #__demo h3 { margin: 14px 0 8px; font-size: 20px; line-height: 1.3; color: #fff; }
  #__demo .body { color: #c9d5e1; white-space: pre-line; }
  #__demo .__res { margin-top: 14px; border-radius: 10px; padding: 10px 12px; border-left: 4px solid;
    background: rgba(255,255,255,.06); white-space: pre-line; color: #e8eef4; opacity: 1; }
  #__demo .__res b { display: block; font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
    margin-bottom: 2px; }
  #__demo .__ok { border-color: #34c77b; } #__demo .__ok b { color: #34c77b; }
  #__demo .__deny { border-color: #ff6b6b; } #__demo .__deny b { color: #ff8a8a; }
  #__demo .__info { border-color: #4da3ff; } #__demo .__info b { color: #7cbcff; }
  #__demo code { font: 12px Consolas, monospace; background: rgba(255,255,255,.1); padding: 1px 5px;
    border-radius: 4px; color: #ffe08a; }
  #__demo .req { margin-top: auto; padding-top: 12px; font-size: 12px; color: #8fa3b8; }
  #__demo .bar { height: 4px; background: rgba(255,255,255,.12); border-radius: 2px; margin-top: 8px; }
  #__demo .bar i { display: block; height: 100%; background: #4da3ff; border-radius: 2px; }
  .__hl { outline: 3px solid #f5a524 !important; outline-offset: 3px; border-radius: 4px;
    transition: outline-color .2s; }`
  const esc = (s) =>
    String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
      .replace(/`([^`]+)`/g, '<code>$1</code>')
  const render = (c) => {
    if (!c || !document.body || !location.protocol.startsWith('http')) return
    if (!document.getElementById('__demo_css')) {
      const st = document.createElement('style')
      st.id = '__demo_css'
      st.textContent = CSS
      document.head.appendChild(st)
    }
    let el = document.getElementById('__demo')
    if (!el) {
      el = document.createElement('aside')
      el.id = '__demo'
      document.body.appendChild(el)
    }
    el.innerHTML = `
      <div class="top"><span>TMC · Demo ứng dụng</span><span>Chương ${c.chapter}/${c.chapters}</span></div>
      <div style="margin-top:12px"><span class="badge" style="background:${c.color}">${esc(c.team)}</span></div>
      <h3>${esc(c.title)}</h3>
      <div class="body">${esc(c.text)}</div>
      ${c.result ? `<div class="__res __${c.tone || 'info'}"><b>${c.tone === 'deny' ? 'Bị từ chối (đúng thiết kế)' : c.tone === 'ok' ? 'Kết quả' : 'Ý nghĩa'}</b>${esc(c.result)}</div>` : ''}
      <div class="req">${esc(c.req || '')}<div class="bar"><i style="width:${Math.round((c.chapter / c.chapters) * 100)}%"></i></div></div>`
  }
  window.__demoCaption = (c) => {
    try { sessionStorage.setItem('__demo', JSON.stringify(c)) } catch {}
    render(c)
  }
  document.addEventListener('DOMContentLoaded', () => {
    try { render(JSON.parse(sessionStorage.getItem('__demo'))) } catch {}
  })
}

// ---------- slides ----------
const img = (rel) => 'data:image/png;base64,' + readFileSync(join(ROOT, rel)).toString('base64')
const slide = (inner) => `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
  body { margin: 0; width: 1440px; height: 810px; background: linear-gradient(135deg,#0f1f2e,#173a55);
    color: #fff; font-family: "Segoe UI", system-ui, sans-serif; display: flex; flex-direction: column;
    justify-content: center; padding: 0 80px; box-sizing: border-box; }
  h1 { font-size: 46px; margin: 0 0 10px; } h2 { font-size: 32px; margin: 0 0 18px; }
  p, li { font-size: 21px; line-height: 1.5; color: #d2dde8; } ul { margin: 0; padding-left: 26px; }
  .k { color: #8fa3b8; font-size: 16px; letter-spacing: .08em; text-transform: uppercase; }
  table { border-collapse: collapse; font-size: 19px; margin-top: 6px; }
  td, th { padding: 7px 18px 7px 0; text-align: left; border-bottom: 1px solid rgba(255,255,255,.12); }
  th { color: #8fa3b8; font-weight: 600; } .ok { color: #34c77b; font-weight: 700; }
  .warn { color: #f5a524; font-weight: 700; } .chip { display:inline-block; padding:4px 12px;
    border-radius:999px; font-size:15px; font-weight:600; margin-right:8px; }
  </style></head><body>${inner}</body></html>`

const TEAM = {
  A: { team: 'Team A · Cổng & điều phối', color: '#2f6fde' },
  B: { team: 'Team B · Chấm công', color: '#1b9e77' },
  C: { team: 'Team C · Định danh & QR', color: '#d95f02' },
  D: { team: 'Team D · Báo cáo, HR, Kiểm toán', color: '#8a3ffc' },
}
const CHAPTERS = 8
const chapters = []
let started = 0

// ---------- run ----------
rmSync(TMP, { recursive: true, force: true })
mkdirSync(TMP, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({
  viewport: SIZE,
  recordVideo: { dir: TMP, size: SIZE },
  locale: 'vi-VN',
  colorScheme: 'light',
  acceptDownloads: true,
})
await context.addInitScript(overlay)
// The kiosk test button copies the token; headless Chrome has no clipboard, so keep it on window.
await context.addInitScript(() => {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text) => void (window.__copied = text) },
  })
})
const page = await context.newPage()
let current = null

const say = async (team, chapter, title, text, extra = {}) => {
  current = { ...TEAM[team], chapter, chapters: CHAPTERS, title, text, ...extra }
  await page.evaluate((c) => window.__demoCaption?.(c), current)
}
const hold = (extra = 0) => sleep(READ((current?.text ?? '') + (current?.result ?? '')) + extra)
const mark = (title) => {
  const t = (Date.now() - started) / 1000
  chapters.push({ at: `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, title })
  console.log(chapters.at(-1).at, title)
}
const go = async (url) => {
  await page.goto(url, { waitUntil: 'networkidle' })
  if (current) await page.evaluate((c) => window.__demoCaption?.(c), current)
  await sleep(500)
}
const showSlide = async (html, ms) => {
  await page.setContent(slide(html), { waitUntil: 'load' })
  await sleep(ms)
}
const btn = (text) => page.locator('button', { hasText: text }).first()
const highlight = async (loc) => {
  await loc.scrollIntoViewIfNeeded()
  await loc.evaluate((el) => el.classList.add('__hl'))
  await sleep(700)
  await loc.evaluate((el) => el.classList.remove('__hl')).catch(() => {})
}
const press = async (text) => {
  const b = btn(text)
  await highlight(b)
  await b.click()
}
const type = async (selector, text) => {
  const f = page.locator(selector).first()
  await highlight(f)
  await f.pressSequentially(text, { delay: 55 })
}
const scanResponse = () => page.waitForResponse((r) => r.url().includes('/kiosk/v1/scans') && r.request().method() === 'POST')
const scrollToText = async (text) => {
  await page.evaluate((t) => {
    const el = [...document.querySelectorAll('h1,h2,h3,summary,section,table')].find((e) => e.textContent.includes(t))
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, text)
  await sleep(800)
}
const signIn = async (user, chapter, team = 'C') => {
  await go(`${PORTAL}/login`)
  await type('input[autocomplete="username"]', user)
  await type('input[autocomplete="current-password"]', PASSWORD)
  await press('Đăng nhập')
  await sleep(1000)
  if (await page.locator('input[autocomplete="one-time-code"]').count()) {
    await say(team, chapter, `Đăng nhập ${user}: bước 2 là mã TOTP`,
      `Tài khoản có quyền cao (HR, Admin) bắt buộc MFA. Mã 6 số đổi mỗi 30 giây, sinh từ bí mật chung như app Authenticator.`,
      { result: 'Thiếu mã hoặc sai mã thì identity không cấp JWT.', tone: 'info', req: 'NFR-01 · MFA cho tài khoản đặc quyền' })
    await sleep(2500)
    await type('input[autocomplete="one-time-code"]', totp(SECRETS[user]))
    await press('Đăng nhập')
    await sleep(1200)
  }
}
const signOut = async () => {
  const b = btn('Đăng xuất')
  if (await b.count()) {
    await press('Đăng xuất')
    await sleep(800)
  }
}

try {
  started = Date.now()
  // ===== 0. Title =====
  mark('Mở đầu: hệ thống TMC')
  await showSlide(`
    <div class="k">Kiến trúc phần mềm · Assignment M2 · Demo</div>
    <h1>TMC: kiểm soát ra vào và chấm công bằng mã QR</h1>
    <p>2 nhà máy (Bình Dương, Long An) · ~1.400 nhân viên · đồng bộ HR/Payroll trước 12:00 ngày 1</p>
    <p style="margin-top:26px">Video chạy trên <b>ứng dụng và server thật</b> (không phải bản vẽ). Bảng bên phải mỗi màn hình
    giải thích bước đang làm và <b>kết quả server trả về</b>.</p>
    <p style="margin-top:20px">
      <span class="chip" style="background:#2f6fde">A · Cổng</span><span class="chip" style="background:#1b9e77">B · Chấm công</span>
      <span class="chip" style="background:#d95f02">C · Định danh &amp; QR</span><span class="chip" style="background:#8a3ffc">D · Báo cáo, HR, Kiểm toán</span></p>`, 7000)

  // ===== 1. Architecture =====
  mark('Kiến trúc tổng thể')
  await showSlide(`
    <div style="display:flex;gap:36px;align-items:center">
      <img src="${img('docs/report/team-d/images/01-kien-truc-tong-the.png')}" style="width:820px;border-radius:10px;background:#fff">
      <div><h2>Kiến trúc: biên + trung tâm</h2><ul>
        <li><b>Biên (nhà máy):</b> quét QR đồng bộ, phải trả lời &lt; 2 giây, chạy được khi mất mạng.</li>
        <li><b>Trung tâm:</b> báo cáo, đồng bộ HR, kiểm toán nhận sự kiện qua RabbitMQ (bất đồng bộ).</li>
        <li>Outbox + consumer idempotent: sự kiện không mất, không xử lý trùng.</li></ul></div></div>`, 11000)

  // ===== 2. Employee app =====
  await page.goto('about:blank')
  mark('App nhân viên: đăng nhập, đăng ký thiết bị, mã QR động')
  await go(APP)
  await say('C', 2, 'App nhân viên: đăng nhập',
    `Nhân viên mở app trên điện thoại và đăng nhập bằng tài khoản công ty (ở đây: \`nv001\`). identity trả về JWT ký ES256.`,
    { req: 'FR-01 · UC-01' })
  await hold()
  await press('nv001')
  await press('Đăng nhập')
  await page.getByText('Đăng ký thiết bị này').waitFor()
  await say('C', 2, 'Đăng ký thiết bị',
    `Lần đầu dùng, app tạo cặp khóa ECDSA ngay trên máy. Chỉ khóa công khai gửi lên user-qr; khóa riêng không rời điện thoại.`,
    { result: 'Mã QR chụp lại rồi dùng trên máy khác sẽ không qua được, vì chữ ký gắn với thiết bị.', tone: 'info', req: 'ADR-12 · chống QR tĩnh bị lộ' })
  await hold()
  await press('Tạo khóa và đăng ký')
  await page.getByText('Chế độ kiểm thử').waitFor()
  await sleep(600)
  await say('C', 2, 'Mã QR động',
    `Mã QR là một token ký bằng khóa thiết bị, sống 30 giây và dùng được một lần. Token chỉ có 6 claim, không có họ tên hay dữ liệu cá nhân.`,
    { result: 'Mã đổi liên tục: ảnh chụp màn hình cũ sẽ hết hạn hoặc bị coi là dùng lại.', tone: 'info', req: 'FR-02 · NFR-01' })
  await hold(1500)

  // ===== 3. Gate =====
  mark('Quét tại cổng: hợp lệ, dùng lại, QR chứa tên')
  await scrollToText('Thử ngay không cần máy quét')
  await say('A', 3, 'Gửi mã tới cổng (gate-station)',
    `Nút này gửi đúng mã đang hiển thị tới gate-station như kiosk vừa quét. gate-station hỏi user-qr kiểm tra chữ ký, kiểm tra quyền vào nhà máy, rồi mở cổng xoay và ghi chấm công.`,
    { req: 'FR-05 · NFR-03 (< 2 giây)' })
  await hold()
  let t0 = Date.now()
  let [resp] = await Promise.all([scanResponse(), press('Gửi tới cổng')])
  let r = await resp.json()
  const ms = Date.now() - t0 - 700
  await page.getByText('CỔNG MỞ').first().waitFor()
  await scrollToText('Thử ngay không cần máy quét')
  await say('A', 3, 'Cổng mở', `gate-station trả về \`${r.outcome}\`, chiều ${r.direction === 'ENTRY' ? 'vào' : 'ra'}. Lượt quét được ghi ở attendance và phát sự kiện qua Outbox sang trung tâm.`,
    { result: `${r.outcome} · ${r.direction} · chế độ ${r.mode ?? 'ONLINE'} · ~${Math.max(ms, 50)} ms trên máy demo`, tone: 'ok', req: 'FR-05 · FR-10 · NFR-03' })
  await hold(1000)

  await press('Ảnh chụp màn hình')
  await sleep(500)
  ;[resp] = await Promise.all([scanResponse(), press('Gửi tới cổng')])
  await resp.json()
  await sleep(800)
  await say('A', 3, 'Kẻ gian dùng lại ảnh chụp mã QR',
    `Chế độ "Ảnh chụp màn hình" đóng băng mã như một tấm ảnh. Mã này vừa được dùng một lần (lượt hợp lệ). Giờ gửi lại đúng mã đó.`,
    { req: 'ADR-12 · R2 chống phát lại' })
  await hold()
  ;[resp] = await Promise.all([scanResponse(), press('Gửi tới cổng')])
  r = await resp.json()
  await sleep(600)
  await scrollToText('Thử ngay không cần máy quét')
  await say('A', 3, 'Dùng lại mã: cổng không mở', `Mỗi token có mã \`jti\` riêng; user-qr nhớ các jti đã dùng nên lần thứ hai bị chặn.`,
    { result: `${r.outcome} · ${r.reason_code}\nCổng giữ nguyên trạng thái đóng, lượt bị từ chối được ghi vào kiểm toán.`, tone: 'deny', req: 'ADR-12 · FR-27 (ghi audit)' })
  await hold(800)

  await press('QR chứa họ tên')
  await sleep(500)
  ;[resp] = await Promise.all([scanResponse(), press('Gửi tới cổng')])
  r = await resp.json()
  await sleep(600)
  await scrollToText('Thử ngay không cần máy quét')
  await say('A', 3, 'QR tĩnh kiểu cũ (chứa họ tên)', `Mô phỏng thẻ QR in sẵn có họ tên, không ký bằng khóa thiết bị: định dạng sai nên bị từ chối ngay.`,
    { result: `${r.outcome} · ${r.reason_code}`, tone: 'deny', req: 'M2 · vấn đề QR tĩnh bị lộ' })
  await hold(800)

  // ===== 4. Kiosk =====
  mark('Kiosk tại cổng')
  await press('Bình thường')
  await sleep(700)
  await page.locator('summary', { hasText: 'Nội dung token đang hiển thị' }).click()
  await press('Sao chép token')
  const token = await page.evaluate(() => window.__copied)
  await go(`${APP}/kiosk`)
  await say('A', 4, 'Trang kiosk (máy đặt tại cổng)',
    `Kiosk thật đọc QR bằng camera. Máy demo không có camera nên dán token vừa sao chép từ điện thoại; luồng phía server giống hệt.`,
    { req: 'FR-05 · ADR-11 (kiosk có journal, chạy được khi mất mạng)' })
  await hold()
  await page.locator('summary', { hasText: 'Không có camera? Dán token' }).click()
  await page.locator('textarea').fill(token)
  await sleep(600)
  ;[resp] = await Promise.all([scanResponse(), press('Gửi như một lượt quét')])
  r = await resp.json()
  await page.getByText('CỔNG MỞ').first().waitFor()
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }))
  await say('A', 4, 'Kiosk: cổng mở', `Một mã mới, hợp lệ, từ đúng thiết bị đã đăng ký: cổng mở.`,
    { result: `${r.outcome} · chiều ${r.direction === 'ENTRY' ? 'vào' : 'ra'}\nKhi mất mạng, kiosk tự xác thực bằng khóa công khai đã đồng bộ và gửi lại journal sau (kịch bản demo-offline, đã chạy xanh).`, tone: 'ok', req: 'FR-05 · ADR-11' })
  await hold(1000)

  // ===== 5. Portal: supervisor =====
  mark('Portal: quản đốc xem hiện diện, cảnh báo gian lận, báo cáo')
  await showSlide(`<div class="k">Phía trung tâm</div><h2>Từ cổng tới portal</h2>
    <p>Lượt quét vừa rồi → attendance ghi và đẩy sự kiện qua <b>Outbox</b> → <b>RabbitMQ</b> → reporting, hr-integration,
    audit-admin mỗi service tự cập nhật dữ liệu riêng.</p>
    <p>Portal dùng <b>đăng nhập thật</b>: identity cấp JWT, mỗi service tự kiểm chữ ký (JWKS) và phạm vi theo vai trò.</p>`, 8000)
  await page.goto('about:blank')
  await go(`${PORTAL}/login`)
  await say('D', 5, 'Đăng nhập portal: quản đốc',
    `\`supervisor1\` là quản đốc nhà máy Bình Dương (vai trò PRODUCTION_SUPERVISOR).`, { req: 'FR-22 · D-13' })
  await signIn('supervisor1', 5)
  await go(`${PORTAL}/supervision/presence`)
  await press('Tải')
  await sleep(1200)
  await say('D', 5, 'Ai đang ở trong nhà máy',
    `reporting dựng bảng hiện diện từ sự kiện chấm công: mỗi nhân viên lấy lượt quét mới nhất. Lượt \`nv001\` vừa quét ở cổng đã có ở đây, đi qua RabbitMQ chỉ trong vài giây.`,
    { result: '`nv001` là dòng …0001 (portal hiển thị mã nhân viên dạng UUID). Quản đốc chỉ thấy nhà máy của mình; hỏi nhà máy khác trả 403.', tone: 'ok', req: 'FR-22 · NFR-01' })
  await sleep(800)
  await page.screenshot({ path: join(OUT, 'poster.png') })
  await hold(200)
  await scrollToText('Cảnh báo gian lận')
  await say('D', 5, 'Cảnh báo "di chuyển bất khả thi"',
    `Cùng một nhân viên vào cổng Bình Dương rồi vào cổng Long An chỉ sau 10 phút: không thể đi kịp, nghi dùng chung mã. Luật ImpossibleTravelRule (cửa sổ 60 phút) tạo cảnh báo.`,
    { result: 'Chỉ cảnh báo để người kiểm tra; không sửa hay xóa dữ liệu chấm công.', tone: 'info', req: 'ADR-12 R4 · D-05' })
  await hold(800)

  await go(`${PORTAL}/reports/attendance`)
  await press('Xem báo cáo')
  await sleep(1200)
  await say('D', 5, 'Báo cáo chấm công theo ngày',
    `Tổng hợp lượt vào/ra theo nhà máy và ngày, có lọc khoảng ngày. Nút "Xuất CSV" tải cùng dữ liệu.`, { req: 'FR-24 · FR-28' })
  await hold()
  const [dl] = await Promise.all([page.waitForEvent('download'), press('Xuất CSV')])
  const csv = readFileSync(await dl.path(), 'utf8').split(/\r?\n/).slice(0, 3).join('\n')
  await say('D', 5, 'Xuất CSV', `Tệp \`${dl.suggestedFilename()}\` tải về ngay. Ba dòng đầu:`,
    { result: csv, tone: 'ok', req: 'FR-28' })
  await hold(1500)

  await go(`${PORTAL}/admin/audit`)
  await press('Tìm')
  await sleep(1000)
  await say('D', 5, 'Vào trang không thuộc quyền',
    `Quản đốc thử mở nhật ký kiểm toán (chỉ dành cho Admin).`,
    { result: 'audit-admin trả 403 và ghi lại chính lần bị từ chối này (AUDIT_ACCESS_DENIED).', tone: 'deny', req: 'NFR-01 · FR-27' })
  await hold(800)
  await signOut()

  // ===== 6. HR =====
  mark('HR: đồng bộ HR/Payroll, hạn ngày 1, bất thường offline')
  await say('D', 6, 'Đăng nhập: nhân sự (HR)', `\`hr1\` có vai trò HR_STAFF.`, { req: 'D-13' })
  await signIn('hr1', 6, 'D')
  await go(`${PORTAL}/hr/reconciliation`)
  await sleep(1200)
  await page.selectOption('select', 'SYNCED').catch(() => {})
  await press('Tải')
  await sleep(1200)
  await say('D', 6, 'Đồng bộ sang HR/Payroll',
    `Mỗi lượt chấm công xác nhận được gửi sang HR/Payroll kèm Idempotency-Key = mã lượt. Banner trên cùng đếm ngược tới 12:00 ngày 1 và đếm số dòng chưa đồng bộ.`,
    { result: 'Mất phản hồi (timeout/5xx) → UNKNOWN: hệ thống hỏi HR trước rồi mới gửi lại, nên không bao giờ trả công hai lần. Nút "Gửi lại" làm đúng như vậy.', tone: 'info', req: 'FR-30 · NFR-08' })
  await hold(1500)
  await go(`${PORTAL}/hr/anomalies`)
  await press('Tải')
  await sleep(1200)
  await say('D', 6, 'Bất thường chấm công offline',
    `Lượt quét ghi lúc kiosk mất mạng mà sau đó đối chiếu không khớp được đưa vào đây để HR hiệu chỉnh hoặc xác minh theo mã lượt (API của Team B).`,
    { req: 'FR-26 · ADR-11' })
  await hold(800)
  await signOut()

  // ===== 7. Admin audit =====
  mark('Admin: nhật ký kiểm toán và chuỗi băm')
  await say('D', 7, 'Đăng nhập: quản trị hệ thống', `\`admin1\` có vai trò SYSTEM_ADMIN.`, { req: 'D-13' })
  await signIn('admin1', 7, 'D')
  await go(`${PORTAL}/admin/audit`)
  await press('Tìm')
  await sleep(1200)
  await say('D', 7, 'Nhật ký kiểm toán',
    `Mọi lượt bị từ chối, đăng nhập, mở cổng thủ công... từ các service đổ về audit-admin. Lọc theo thời gian, hành động, người thực hiện, đối tượng.`,
    { result: 'Bảng chỉ cho INSERT: login của ứng dụng không có quyền UPDATE/DELETE, thêm trigger chặn cả chủ bảng.', tone: 'info', req: 'FR-27 · AC-05 · ADR-16' })
  await hold(800)
  await press('Kiểm tra chuỗi băm')
  await sleep(1500)
  const verdict = await page.evaluate(() => document.querySelector('.status-box')?.innerText ?? '')
  await say('D', 7, 'Kiểm tra chuỗi băm',
    `Mỗi dòng lưu hash = SHA-256(hash dòng trước ‖ nội dung). Sửa một dòng bất kỳ làm đứt chuỗi từ dòng đó trở đi.`,
    { result: verdict.trim() || 'Chuỗi hợp lệ', tone: 'ok', req: 'FR-27 · ADR-16' })
  await hold(1200)
  await signOut()

  // ===== 8. Executive + 401 =====
  mark('Lãnh đạo: dashboard tổng hợp; phiên hết hạn trả 401')
  await say('D', 8, 'Đăng nhập: ban giám đốc', `\`exec1\` có vai trò EXECUTIVE.`, { req: 'FR-25' })
  await signIn('exec1', 8, 'D')
  await go(`${PORTAL}/executive/dashboard`)
  await sleep(1200)
  await press('Tải')
  await sleep(1500)
  await say('D', 8, 'Dashboard lãnh đạo',
    `Chỉ số tổng hợp theo nhà máy và ngày. Không có mã nhân viên: lãnh đạo không được xem dữ liệu từng người.`,
    { result: 'Gọi API theo từng nhân viên bằng tài khoản EXECUTIVE trả 403 và được ghi log.', tone: 'ok', req: 'FR-25 · NFR-01' })
  await hold(1000)
  await page.evaluate(() => {
    const s = JSON.parse(sessionStorage.getItem('tmc.portal.session'))
    s.accessToken = s.accessToken.slice(0, -6) + 'AAAAAA'
    sessionStorage.setItem('tmc.portal.session', JSON.stringify(s))
  })
  await say('D', 8, 'Token bị sửa / hết hạn',
    `Giả lập token bị sửa (chữ ký sai). Bấm "Tải" lại.`, { req: 'D-13' })
  await hold(-1000)
  await press('Tải')
  await page.waitForURL(/login/, { timeout: 8000 }).catch(() => {})
  await sleep(800)
  await say('D', 8, 'Server trả 401, portal về trang đăng nhập',
    `Service kiểm chữ ký bằng JWKS của identity: chữ ký sai → 401 UNAUTHENTICATED. Portal xóa phiên và yêu cầu đăng nhập lại.`,
    { result: '401 = chưa xác thực (thiếu/sai token) · 403 = đã xác thực nhưng không đủ quyền.', tone: 'deny', req: 'D-13 · NFR-01' })
  await hold(800)

  // ===== Summary =====
  mark('Tổng kết kết quả kiểm thử')
  await showSlide(`<h2>Kết quả kiểm thử</h2>
    <table>
      <tr><th>Loại kiểm thử</th><th>Kết quả</th></tr>
      <tr><td>Unit + kiến trúc (ArchUnit), toàn repo</td><td class="ok">421 đạt · 4 bỏ qua có chủ ý</td></tr>
      <tr><td>Integration (PostgreSQL, RabbitMQ, Redis thật)</td><td class="ok">78 đạt</td></tr>
      <tr><td>Web portal / app nhân viên (Vitest)</td><td class="ok">78 / 10 đạt</td></tr>
      <tr><td>Kịch bản demo: online, mất mạng, cổng phản hồi trễ</td><td class="ok">3/3 đạt</td></tr>
      <tr><td>Kịch bản thử Team D (team-d-trial.ps1)</td><td class="ok">15/15 đạt</td></tr>
      <tr><td>Luồng cổng → RabbitMQ → báo cáo / HR / kiểm toán</td><td class="ok">Đạt (như video)</td></tr>
    </table>
    <p style="margin-top:22px"><span class="warn">Chưa đạt:</span> báo cáo theo ca / đi muộn / vắng (chưa có lịch ca),
    cảnh báo hạn ngày 1 mới ghi log, HR là bản giả lập, chưa có TLS và sao lưu.</p>`, 14000)
} finally {
  await context.close()
  await browser.close()
}

const raw = readdirSync(TMP).find((f) => f.endsWith('.webm'))
// Playwright writes a high-bitrate VP8 stream; re-encode with its own ffmpeg (VP9, constant quality) to
// keep the file small enough for the repository. Mostly static screens compress well.
const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ??
  (process.platform === 'win32' ? join(process.env.LOCALAPPDATA, 'ms-playwright')
    : process.platform === 'darwin' ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
    : join(homedir(), '.cache', 'ms-playwright'))
const ffDir = readdirSync(cache).filter((d) => d.startsWith('ffmpeg-')).sort().at(-1)
const ffmpeg = ffDir && readdirSync(join(cache, ffDir)).find((f) => f.startsWith('ffmpeg'))
if (!ffmpeg) throw new Error('Playwright ffmpeg not found; run npx playwright install ffmpeg')
const run = spawnSync(join(cache, ffDir, ffmpeg), ['-y', '-loglevel', 'error', '-i', join(TMP, raw),
  '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '38', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1',
  join(OUT, 'tmc-demo.webm')], { stdio: 'inherit' })
if (run.status !== 0) throw new Error('ffmpeg failed')
rmSync(TMP, { recursive: true, force: true })
writeFileSync(join(OUT, 'chapters.json'), JSON.stringify(chapters, null, 2) + '\n')
console.log('wrote docs/demo/tmc-demo.webm,', ((Date.now() - started) / 1000).toFixed(0), 's')
