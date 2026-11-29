// Screenshots of the Team D portal pages for the report (docs/report/team-d/images/ui-*.png), taken
// from the REAL portal against running services. Before running:
//   - edge services up (pwsh scripts/dev/local-stack.ps1 start), attendance on the default profile
//     so its events reach RabbitMQ, and reporting, hr-integration, audit-admin on the default profile
//   - the portal dev server on 5173 (npm --prefix apps/web-portal run dev)
// The script first creates data (scans at the gate, a BD -> LA pair for the fraud rule), then logs
// in as each role through the login page and captures the pages.
//
//   cd scripts/docs && node capture-team-d.mjs
import crypto from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, '..', '..', 'docs', 'report', 'team-d', 'images')
const PORTAL = 'http://localhost:5173'
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(existsSync)
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PASSWORD = 'dev-only-change-me'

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
const SECRETS = { admin1: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', hr1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }

// ---------- data: real scans through gate-station, as the employee app and kiosk do ----------
const b64u = (bytes) => Buffer.from(bytes).toString('base64url')
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)))
const devices = new Map()
async function scan(username, gate) {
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
    enc({ sub: d.subject, jti: crypto.randomUUID(), iat, exp: iat + 30, fac: ['BD', 'LA'], nonce: 'rep00001' })
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, d.pair.privateKey, new TextEncoder().encode(input))
  const r = await fetch('http://localhost:8081/kiosk/v1/scans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), 'X-Kiosk-Id': 'REPORT' },
    body: JSON.stringify({ gate_id: gate, qr_token: `${input}.${b64u(new Uint8Array(sig))}`, scanned_at: new Date().toISOString() }),
  })
  const body = await r.json()
  console.log(`scan ${username} ${gate}: ${body.outcome} ${body.reason_code ?? ''}`)
}

// a BD then LA pair ten minutes apart, published as attendance would, for the fraud rule
async function publishTravelPair() {
  const auth = 'Basic ' + Buffer.from('tmc:tmc').toString('base64')
  const employee = '0192a1c0-0000-7000-8000-000000000005'
  const t0 = Date.now() - 25 * 60_000
  for (const [factory, at] of [['BD', t0], ['LA', t0 + 10 * 60_000]]) {
    const scannedAt = new Date(at).toISOString()
    const envelope = {
      messageId: crypto.randomUUID(), eventType: 'AttendanceConfirmed', schemaVersion: 1,
      eventId: crypto.randomUUID(), aggregateVersion: 5, occurredAt: scannedAt, correlationId: 'report',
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
  console.log('published BD -> LA pair')
}

await scan('nv002', 'BD-GATE-01')
await scan('nv004', 'BD-GATE-01')
await scan('nv001', 'BD-GATE-01')
await scan('nv003', 'BD-GATE-01') // inactive: denied, audited
await scan('nv004', 'BD-GATE-02') // exit
await publishTravelPair()
await sleep(4000)

// ---------- screenshots ----------
const browser = await puppeteer.launch({ executablePath: chrome, headless: true })
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 2 })
const shot = async (name, full = true) => {
  await sleep(600)
  writeFileSync(join(OUT, `ui-${name}.png`), await page.screenshot({ type: 'png', fullPage: full }))
  console.log('shot', name)
}
const click = async (text) => {
  const buttons = await page.$$('button')
  for (const b of buttons) {
    const t = await b.evaluate((el) => el.textContent ?? '')
    if (t.includes(text)) {
      await b.click()
      return true
    }
  }
  console.log('  (no button', text, ')')
  return false
}
const signIn = async (user, beforeMfa) => {
  await page.goto(`${PORTAL}/login`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => sessionStorage.clear())
  await page.goto(`${PORTAL}/login`, { waitUntil: 'networkidle0' })
  await page.type('input[autocomplete="username"]', user)
  await page.type('input[autocomplete="current-password"]', PASSWORD)
  await click('Đăng nhập')
  await sleep(800)
  if (await page.$('input[autocomplete="one-time-code"]')) {
    if (beforeMfa) await shot(beforeMfa, false)
    await page.type('input[autocomplete="one-time-code"]', totp(SECRETS[user]))
    await click('Đăng nhập')
    await sleep(1000)
  }
}
const open = async (path) => {
  await page.goto(`${PORTAL}${path}`, { waitUntil: 'networkidle0' })
  await sleep(500)
}

try {
  await page.goto(`${PORTAL}/login`, { waitUntil: 'networkidle0' })
  await shot('01-dang-nhap', false)

  await signIn('supervisor1')
  await open('/supervision/presence')
  await click('Tải')
  await shot('02-hien-dien-canh-bao')
  await open('/reports/attendance')
  await click('Xem báo cáo')
  await sleep(800)
  await shot('03-bao-cao-cham-cong')
  await open('/admin/audit')
  await click('Tìm')
  await shot('04-sai-quyen-403', false)

  await signIn('hr1', '05-dang-nhap-totp')
  await open('/hr/reconciliation')
  await sleep(1200)
  await page.select('select', 'SYNCED')
  await click('Tải')
  await sleep(800)
  await shot('06-dong-bo-hr')
  await open('/hr/anomalies')
  await click('Tải')
  await sleep(800)
  await shot('07-bat-thuong-hr')

  await signIn('admin1')
  await open('/admin/audit')
  await click('Tìm')
  await sleep(800)
  await click('Kiểm tra chuỗi băm')
  await sleep(800)
  await shot('08-kiem-toan', false)

  await signIn('exec1')
  await open('/executive/dashboard')
  await sleep(1500)
  await click('Tải')
  await sleep(1000)
  await shot('09-dashboard-lanh-dao')
} finally {
  await browser.close()
}
