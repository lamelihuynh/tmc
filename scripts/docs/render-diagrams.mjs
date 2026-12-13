// Renders every docs/report/team-d/diagrams/*.mmd to an SVG and a PNG in
// docs/report/team-d/images, for report tools that do not draw Mermaid. Fails on a syntax error.
// Needs network access to load Mermaid from jsDelivr.
//
//   cd scripts/docs && node render-diagrams.mjs [name-filter]
//
// Diagrams are drawn at their natural size (useMaxWidth off) and captured at SCALE x (default 3), so
// text stays sharp when the PNG is placed full width in Word or PDF.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '..', '..', 'docs', 'report', 'team-d', 'diagrams')
const OUT = join(HERE, '..', '..', 'docs', 'report', 'team-d', 'images')
const filter = process.argv[2] ?? ''
const SCALE = Number(process.env.SCALE ?? 3)

const chrome =
  process.env.CHROME_PATH ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync)
if (!chrome) throw new Error('Chrome not found; set CHROME_PATH')

const files = readdirSync(SRC).filter((f) => f.endsWith('.mmd') && f.includes(filter)).sort()
const browser = await puppeteer.launch({ executablePath: chrome, headless: true })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1600, height: 1200, deviceScaleFactor: SCALE })
  await page.setContent(
    `<body style="margin:0;background:#fff"><div id="out" style="display:inline-block;padding:20px;background:#fff"></div>
     <script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"></script></body>`,
    { waitUntil: 'networkidle0' },
  )
  for (const file of files) {
    const src = readFileSync(join(SRC, file), 'utf8')
    const result = await page.evaluate(async (code) => {
      try {
        const natural = { useMaxWidth: false }
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'loose',
          htmlLabels: true,
          flowchart: natural,
          sequence: natural,
          er: natural,
          state: natural,
          class: natural,
        })
        const { svg } = await mermaid.render('d' + Math.random().toString(36).slice(2), code)
        document.getElementById('out').innerHTML = svg
        return { svg }
      } catch (e) {
        return { error: String(e?.message ?? e) }
      }
    }, src)
    if (result.error) throw new Error(`${file}: ${result.error}`)
    const name = basename(file, '.mmd')
    writeFileSync(join(OUT, name + '.svg'), result.svg)
    const el = await page.$('#out')
    writeFileSync(join(OUT, name + '.png'), await el.screenshot({ type: 'png' }))
    console.log('rendered', name)
  }
} finally {
  await browser.close()
}
