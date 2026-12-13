// Builds docs/report/team-d/BAO-CAO.docx (Word) from BAO-CAO.md and the images next to it.
//   - A4, Times New Roman 13 pt, cover page, table of contents (Word fills it when the file opens)
//   - images trimmed of empty margins and sized to stay legible: a wide figure gets a landscape page
//     when that makes it noticeably larger; the wide central ERD is re-packed into rows
//   - captions ("*Hình N. ...*" under an image) kept on the same page as their image
//
// Run render-diagrams.mjs first so the diagram PNGs are high resolution.
//   cd scripts/docs && node build-report-docx.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat,
  PageBreak, PageNumber, PageOrientation, Packer, Paragraph, SectionType, ShadingType, Table,
  TableCell, TableOfContents, TableRow, TextRun, WidthType,
} from 'docx'
import JSZip from 'jszip'
import { PNG } from 'pngjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DIR = join(HERE, '..', '..', 'docs', 'report', 'team-d')
const OUT = join(DIR, 'BAO-CAO.docx')
const md = readFileSync(join(DIR, 'BAO-CAO.md'), 'utf8').split(/\r?\n/)

// ---------- page geometry (DXA: 1440 per inch; images in px at 96 dpi) ----------
const A4 = { w: 11906, h: 16838 }
const MARGIN = { top: 1134, bottom: 1134, left: 1418, right: 1134 } // 2 cm, 2.5 cm binding side
// Figure pages in landscape use narrow 1.27 cm margins so wide diagrams are printed as large as possible.
const LAND_MARGIN = { top: 720, bottom: 720, left: 720, right: 720 }
const dxaToPx = (d) => Math.floor((d / 1440) * 96)
const PORTRAIT_BOX = { w: dxaToPx(A4.w - MARGIN.left - MARGIN.right), h: dxaToPx(A4.h - 2268) - 120 }
const LAND_BOX = { w: dxaToPx(A4.h - 1440), h: dxaToPx(A4.w - 1440) - 120 }
const CONTENT_DXA = A4.w - MARGIN.left - MARGIN.right

const FONT = 'Times New Roman'
const MONO = 'Consolas'
const ACCENT = '1F3864'

// ---------- images ----------
const readPng = (file) => PNG.sync.read(readFileSync(join(DIR, file)))
const crop = (src, x, y, w, h) => {
  const out = new PNG({ width: w, height: h })
  PNG.bitblt(src, out, x, y, w, h, 0, 0)
  return out
}
const px = (img, x, y) => {
  const i = (img.width * y + x) << 2
  return [img.data[i], img.data[i + 1], img.data[i + 2]]
}
const differs = (a, b) => Math.abs(a[0] - b[0]) > 14 || Math.abs(a[1] - b[1]) > 14 || Math.abs(a[2] - b[2]) > 14
/** Bounding box of everything that is not the background colour (taken from the top-left pixel). */
function contentBox(img, x0 = 0, x1 = img.width) {
  const bg = px(img, 0, 0)
  let minX = x1, minY = img.height, maxX = x0 - 1, maxY = -1
  for (let y = 0; y < img.height; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      if (differs(px(img, x, y), bg)) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 2, h: maxY - minY + 2 }
}
function trim(img, pad) {
  const b = contentBox(img)
  if (!b) return img
  const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad)
  return crop(img, x, y, Math.min(img.width - x, b.w + 2 * pad), Math.min(img.height - y, b.h + 2 * pad))
}
/** Splits a wide image at empty vertical gaps and stacks the pieces into rows no wider than maxW. */
function repack(img, maxW, gap) {
  const bg = px(img, 0, 0)
  const used = []
  for (let x = 0; x < img.width; x++) {
    let any = false
    for (let y = 0; y < img.height && !any; y += 2) any = differs(px(img, x, y), bg)
    used.push(any)
  }
  const pieces = []
  let start = -1, blank = 0
  for (let x = 0; x <= img.width; x++) {
    const on = x < img.width && used[x]
    if (on) {
      if (start < 0) start = x
      blank = 0
    } else if (start >= 0 && ++blank > 60) {
      const b = contentBox(img, start, x - blank + 1)
      if (b) pieces.push(crop(img, b.x, b.y, b.w, b.h))
      start = -1
    }
  }
  if (start >= 0) {
    const b = contentBox(img, start, img.width)
    if (b) pieces.push(crop(img, b.x, b.y, b.w, b.h))
  }
  const rows = [[]]
  let width = 0
  for (const p of pieces) {
    if (rows.at(-1).length && width + gap + p.width > maxW) {
      rows.push([])
      width = 0
    }
    width += (rows.at(-1).length ? gap : 0) + p.width
    rows.at(-1).push(p)
  }
  const rowW = rows.map((r) => r.reduce((s, p) => s + p.width, 0) + gap * (r.length - 1))
  const rowH = rows.map((r) => Math.max(...r.map((p) => p.height)))
  const W = Math.max(...rowW) + 2 * gap
  const H = rowH.reduce((s, h) => s + h, 0) + gap * (rows.length + 1)
  const out = new PNG({ width: W, height: H })
  out.data.fill(255)
  let y = gap
  rows.forEach((r, i) => {
    let x = gap + Math.floor((W - 2 * gap - rowW[i]) / 2)
    for (const p of r) {
      PNG.bitblt(p, out, 0, 0, p.width, p.height, x, y)
      x += p.width + gap
    }
    y += rowH[i] + gap
  })
  return out
}

/** Device pixels per CSS pixel the PNG was captured at. */
const captureScale = (file) => (/^(ui-|01-|10-)/.test(file.split('/').pop()) ? 2 : 3)

function prepare(file) {
  const scale = captureScale(file)
  let img = readPng(file)
  if (file.includes('04-erd-central')) img = repack(img, 2500, 90)
  img = trim(img, 12 * scale)
  const css = { w: img.width / scale, h: img.height / scale }
  const fit = (box) => Math.min(1, box.w / css.w, box.h / css.h)
  const portrait = fit(PORTRAIT_BOX)
  const landscape = fit(LAND_BOX)
  const land = landscape > portrait * 1.05
  const k = land ? landscape : portrait
  return {
    data: PNG.sync.write(img),
    width: Math.round(css.w * k),
    height: Math.round(css.h * k),
    landscape: land,
    screenshot: file.includes('ui-'),
  }
}

// ---------- inline markdown: **bold**, *italic*, `code` ----------
function runs(text, base = {}) {
  const out = []
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/)) {
    if (!part) continue
    if (part.startsWith('**')) out.push(new TextRun({ ...base, text: part.slice(2, -2), bold: true }))
    else if (part.startsWith('`'))
      out.push(new TextRun({
        ...base, text: part.slice(1, -1), font: MONO, size: Math.round((base.size ?? 26) * 0.82),
        
      }))
    else if (part.startsWith('*')) out.push(new TextRun({ ...base, text: part.slice(1, -1), italics: true }))
    else out.push(new TextRun({ ...base, text: part }))
  }
  return out
}

// ---------- tables ----------
const BORDER = { style: BorderStyle.SINGLE, size: 4, color: '999999' }
function table(rows) {
  const n = rows[0].length
  const weight = Array.from({ length: n }, (_, c) =>
    Math.max(4, Math.sqrt(Math.max(...rows.map((r) => (r[c] ?? '').replace(/[*`]/g, '').length)))))
  const sum = weight.reduce((a, b) => a + b, 0)
  const widths = weight.map((w) => Math.floor((w / sum) * CONTENT_DXA))
  widths[n - 1] += CONTENT_DXA - widths.reduce((a, b) => a + b, 0)
  return new Table({
    width: { size: CONTENT_DXA, type: WidthType.DXA },
    columnWidths: widths,
    borders: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER, insideHorizontal: BORDER, insideVertical: BORDER },
    rows: rows.map((r, i) => new TableRow({
      tableHeader: i === 0,
      cantSplit: true,
      children: widths.map((w, c) => new TableCell({
        width: { size: w, type: WidthType.DXA },
        margins: { top: 50, bottom: 50, left: 90, right: 90 },
        shading: i === 0 ? { type: ShadingType.CLEAR, fill: 'E7E6E6', color: 'auto' } : undefined,
        children: [new Paragraph({
          spacing: { before: 0, after: 0, line: 252 },
          children: runs(r[c] ?? '', { size: 22, bold: i === 0 }),
        })],
      })),
    })),
  })
}

// ---------- body ----------
const sections = [] // { landscape, children }
let body = []
const flush = (landscape) => {
  if (body.length) sections.push({ landscape, children: body })
  body = []
}
const caption = (text) => new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { before: 60, after: 240 },
  children: runs(text.replace(/^\*|\*$/g, ''), { size: 22, italics: true }),
})
const HEADING = { 2: HeadingLevel.HEADING_1, 3: HeadingLevel.HEADING_2, 4: HeadingLevel.HEADING_3, 5: HeadingLevel.HEADING_4 }

let title = ''
for (let i = 0; i < md.length; i++) {
  const line = md[i]
  if (!line.trim()) continue
  const h = line.match(/^(#{1,5})\s+(.*)$/)
  if (h) {
    if (h[1].length === 1) { title = h[2]; continue }
    const level = h[1].length
    if (level === 2 && body.length) body.push(new Paragraph({ children: [new PageBreak()] }))
    body.push(new Paragraph({ heading: HEADING[level], children: runs(h[2]) }))
    continue
  }
  const img = line.match(/^!\[([^\]]*)\]\(([^)]+)\)/)
  if (img) {
    const pic = prepare(img[2])
    let cap = ''
    let j = i + 1
    while (j < md.length && !md[j].trim()) j++
    if (/^\*Hình/.test(md[j] ?? '')) { cap = md[j].trim(); i = j }
    const picture = new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 120, after: 0 },
      children: [new ImageRun({
        type: 'png', data: pic.data,
        transformation: { width: pic.width, height: pic.height },
        altText: { title: img[1], description: cap || img[1], name: img[1] },
        outline: pic.screenshot ? { type: 'solidFill', solidFillType: 'rgb', value: 'B4BCC8' } : undefined,
      })],
    })
    if (pic.landscape) {
      flush(false)
      body.push(picture)
      if (cap) body.push(caption(cap))
      flush(true)
    } else {
      body.push(picture)
      if (cap) body.push(caption(cap))
    }
    continue
  }
  if (line.startsWith('|')) {
    const rows = []
    while (i < md.length && md[i].startsWith('|')) {
      const cells = md[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells)
      i++
    }
    i--
    body.push(table(rows))
    body.push(new Paragraph({ spacing: { before: 0, after: 120 }, children: [] }))
    continue
  }
  if (/^- /.test(line)) {
    body.push(new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60 }, children: runs(line.slice(2)) }))
    continue
  }
  if (line.startsWith('>')) {
    body.push(new Paragraph({
      spacing: { before: 120, after: 200 },
      indent: { left: 200 },
      border: { left: { style: BorderStyle.SINGLE, size: 12, color: '808080', space: 8 } },
      children: runs(line.replace(/^>\s*/, ''), { italics: true }),
    }))
    continue
  }
  body.push(new Paragraph({ alignment: AlignmentType.JUSTIFIED, children: runs(line) }))
}
flush(false)

// ---------- cover + contents ----------
const cover = [
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: 'KIẾN TRÚC PHẦN MỀM · ASSIGNMENT M2', size: 26 })] }),
  new Paragraph({ spacing: { before: 3200, after: 0 }, children: [] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [new TextRun({ text: 'BÁO CÁO HIỆN THỰC HỆ THỐNG TMC', bold: true, size: 44, color: ACCENT })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Kiểm soát ra vào và chấm công bằng mã QR', size: 30 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: ACCENT, space: 8 } }, spacing: { after: 480 }, children: [new TextRun({ text: 'Kiến trúc, cơ sở dữ liệu, hiện thực và kiểm thử', size: 28, italics: true })] }),
  new Paragraph({ spacing: { before: 4200 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Tháng 11/2026', size: 26 })] }),
  new Paragraph({ children: [new PageBreak()] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [new TextRun({ text: 'MỤC LỤC', bold: true, size: 32, color: ACCENT })] }),
  new TableOfContents('Mục lục', { hyperlink: true, headingStyleRange: '1-3' }),
]

const header = () => new Header({
  children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF', space: 4 } },
    children: [new TextRun({ text: 'TMC · Báo cáo hiện thực hệ thống', size: 18 })],
  })],
})
const footer = () => new Footer({
  children: [new Paragraph({
    alignment: AlignmentType.CENTER,
    children: [new TextRun({ children: ['Trang ', PageNumber.CURRENT, ' / ', PageNumber.TOTAL_PAGES], size: 18 })],
  })],
})
const page = (landscape) => ({
  page: {
    size: { width: A4.w, height: A4.h, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
    margin: landscape ? LAND_MARGIN : MARGIN,
  },
})

const heading = (size, before, after) => ({
  run: { font: FONT, size, bold: true, color: ACCENT },
  paragraph: { spacing: { before, after }, keepNext: true, keepLines: true },
})
const doc = new Document({
  creator: 'TMC',
  title: 'Báo cáo hiện thực hệ thống TMC',
  features: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: FONT, size: 26 }, paragraph: { spacing: { after: 100, line: 288 } } },
      heading1: heading(34, 0, 200),
      heading2: heading(30, 280, 140),
      heading3: heading(27, 220, 100),
      heading4: { ...heading(26, 180, 80), run: { font: FONT, size: 26, bold: true, color: ACCENT } },
    },
  },
  numbering: {
    config: [{
      reference: 'bullets',
      levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 540, hanging: 270 } } } }],
    }],
  },
  sections: [
    { properties: { ...page(false) }, children: cover },
    ...sections.map((s, i) => ({
      properties: { ...page(s.landscape), type: SectionType.NEXT_PAGE, ...(i === 0 ? { page: { ...page(false).page, pageNumbers: { start: 1 } } } : {}) },
      headers: { default: header() },
      footers: { default: footer() },
      children: s.children,
    })),
  ],
})
// Drop the ZIP's folder entries: Word has refused files that have them when opened through a co-editing service.
const packed = await JSZip.loadAsync(await Packer.toBuffer(doc))
const clean = new JSZip()
for (const [name, entry] of Object.entries(packed.files)) {
  if (!entry.dir) clean.file(name, await entry.async('uint8array'), { createFolders: false })
}
writeFileSync(OUT, await clean.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
console.log('wrote', OUT, `(${sections.length} sections, ${sections.filter((s) => s.landscape).length} landscape)`)
