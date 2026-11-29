// Converts hand-drawn SVGs in docs/report/team-d/images to PNG (2x) with headless Chrome.
//   cd scripts/docs && node svg-to-png.mjs 01-kien-truc-tong-the [...]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'report', 'team-d', 'images')
const chrome =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(
    existsSync,
  )
const browser = await puppeteer.launch({ executablePath: chrome, headless: true })
try {
  const page = await browser.newPage()
  for (const name of process.argv.slice(2)) {
    const svg = readFileSync(join(DIR, name + '.svg'), 'utf8')
    const [, w, h] = svg.match(/viewBox="0 0 (\d+) (\d+)"/)
    await page.setViewport({ width: Number(w), height: Number(h), deviceScaleFactor: 2 })
    await page.setContent(`<body style="margin:0">${svg}</body>`)
    const el = await page.$('svg')
    writeFileSync(join(DIR, name + '.png'), await el.screenshot({ type: 'png' }))
    console.log('png', name)
  }
} finally {
  await browser.close()
}
