// One A4 sheet to print, cut, stick and test.
//
// Everything measured so far has been synthetic: I degraded PNGs in software. Real paper,
// real ink spread, real curved surfaces and real phone cameras are the conditions this has
// never seen, and the one number nobody knows is how small a label can get before it stops
// working. So the sheet is a size ladder, not nine identical copies — printing the same
// thing nine times tells you nothing you did not already know.
//
// The top half brackets the failure point. The bottom half is stock at a usable size, so the
// same sheet that answers the question also produces stickers worth keeping.
//
// Run: node scripts/build-print-sheet.mjs   →  out/demo/AIQR-打印测试-A4.png

import fs from 'node:fs/promises'
import sharp from 'sharp'
import * as ID from '../src/aiqr-id.mjs'
import { render } from '../src/render.mjs'

const URL = 'https://aiqr.cc/demo/u-claw'
const SUMMARY = 'U-Claw 虾盘 — 便携 AI 助手 U 盘 | 说明书+Agent'

const DPI = 300
const mm = (v) => Math.round((v * DPI) / 25.4)
const A4W = mm(210)
const A4H = mm(297)
const MARGIN = mm(10)

const SANS = 'Microsoft YaHei,PingFang SC,Noto Sans CJK SC,Segoe UI,Arial,sans-serif'
const MONO = 'Consolas,Menlo,DejaVu Sans Mono,monospace'

// Bracketing the unknown: 60mm is comfortably fine, 15mm is almost certainly too small.
// The answer is somewhere in between and only a real printer can say where.
// Two rows of similar total width, so the block reads as a block rather than a ragged edge.
const LADDER_ROWS = [[60, 45], [35, 28, 22, 18]]
const STOCK_MM = 40
const STOCK_COLS = 4

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const svgText = (x, y, text, { size = 30, family = SANS, fill = '#111', weight = 400, anchor = 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`

const id = await ID.fromUrl(URL)
// Render once, large, then downscale per tile — resampling one crisp master keeps every
// tile's module edges consistent instead of re-snapping the QR grid at six different sizes.
const master = await render({ url: URL, summary: SUMMARY, id, px: 2048, ec: 'M' })
const masterMeta = await sharp(master.png).metadata()
const ASPECT = masterMeta.height / masterMeta.width

const tile = async (widthPx) => sharp(master.png).resize({ width: widthPx }).png().toBuffer()

const composites = []
const overlay = []

// --- header ---------------------------------------------------------------
let y = MARGIN + mm(6)
overlay.push(svgText(MARGIN, y, 'AIQR 打印测试', { size: 58, weight: 700 }))
overlay.push(svgText(A4W - MARGIN, y, `${URL}`, { size: 26, family: MONO, fill: '#666', anchor: 'end' }))
y += mm(7)
overlay.push(svgText(A4W - MARGIN, y, `AIQR:${id}`, { size: 26, family: MONO, fill: '#666', anchor: 'end' }))
y += mm(3)
overlay.push(svgText(MARGIN, y, '打印后请按实际尺寸核对：A4 纸宽应为 210mm。缩放打印会让下面的毫米标注失真。', { size: 26, fill: '#444' }))
y += mm(6)
overlay.push(svgText(MARGIN, y, '每张沿灰框裁下，贴到 U 盘或包装上，然后逐张测三件事：', { size: 28, fill: '#111', weight: 600 }))
y += mm(6)
for (const [i, line] of [
  '① 微信 / 相机能不能扫出二维码',
  '② 手机拍一张，发给 AI，问它「这是什么」——它读得出下面三行字吗',
  '③ 第三行的标识符，AI 有没有逐字符读对（错一个字符就算失败）',
].entries()) {
  overlay.push(svgText(MARGIN + mm(3), y + i * mm(5), line, { size: 26, fill: '#333' }))
}
y += mm(5) * 3 + mm(3)
overlay.push(`<rect x="${MARGIN}" y="${y}" width="${A4W - MARGIN * 2}" height="2" fill="#ddd"/>`)
y += mm(7)

const GAP = mm(7)
const BLEED = mm(1.5)

/**
 * Lay a row of tiles out along a shared bottom edge.
 *
 * Top-aligning tiles of different heights leaves a ragged lower edge and scatters the size
 * captions across six different baselines, which is what made the first attempt look like
 * spilled type. Sharing a baseline costs nothing and reads as a grid.
 */
async function layRow (widthsMm, topY, { caption = true } = {}) {
  const tiles = widthsMm.map((w) => ({ w, px: mm(w), h: Math.round(mm(w) * ASPECT) }))
  const total = tiles.reduce((a, t) => a + t.px, 0) + GAP * (tiles.length - 1)
  const tallest = Math.max(...tiles.map((t) => t.h))
  let x = MARGIN + Math.max(0, Math.round((A4W - MARGIN * 2 - total) / 2))
  for (const t of tiles) {
    const top = topY + (tallest - t.h) // bottom-aligned
    composites.push({ input: await tile(t.px), left: x, top })
    overlay.push(`<rect x="${x - BLEED}" y="${top - BLEED}" width="${t.px + BLEED * 2}" height="${t.h + BLEED * 2}" fill="none" stroke="#c9c9c9" stroke-width="2"/>`)
    if (caption) {
      overlay.push(svgText(x + t.px / 2, topY + tallest + mm(6), `${t.w} mm`, { size: 30, family: MONO, fill: '#555', weight: 700, anchor: 'middle' }))
    }
    x += t.px + GAP
  }
  return topY + tallest + (caption ? mm(9) : mm(4))
}

// --- section A: size ladder ------------------------------------------------
overlay.push(svgText(MARGIN, y, '一、尺寸梯度 — 找出还能用的最小尺寸', { size: 34, weight: 700 }))
y += mm(7)
for (const row of LADDER_ROWS) y = await layRow(row, y) + mm(1)

y += mm(2)
overlay.push(`<rect x="${MARGIN}" y="${y}" width="${A4W - MARGIN * 2}" height="2" fill="#ddd"/>`)
y += mm(6)

// --- section B: usable stock ----------------------------------------------
overlay.push(svgText(MARGIN, y, `二、${STOCK_MM}mm 常用尺寸 — 裁下来直接贴`, { size: 34, weight: 700 }))
y += mm(7)
// Fit whatever the page has room for rather than a fixed count. A hardcoded row count is a
// row that silently prints half off the paper the moment anything above it grows.
const stockH = Math.round(mm(STOCK_MM) * ASPECT)
const footerRoom = mm(9)
const limit = A4H - MARGIN - footerRoom
let stockRows = 0
while (y + stockH <= limit) {
  y = await layRow(new Array(STOCK_COLS).fill(STOCK_MM), y, { caption: false }) + mm(3)
  stockRows++
}
if (y > A4H - MARGIN - footerRoom) throw new Error(`layout overflows the page: ${y} > ${A4H - MARGIN - footerRoom}`)

// --- footer ----------------------------------------------------------------
overlay.push(svgText(MARGIN, A4H - MARGIN, 'aiqr.cc  ·  github.com/dongsheng123132/aiqr  ·  CC0  ·  A4 300DPI 实际尺寸打印，勿缩放', { size: 24, fill: '#999' }))

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${A4W}" height="${A4H}">${overlay.join('')}</svg>`
composites.push({ input: Buffer.from(svg), left: 0, top: 0 })

const out = 'out/demo/AIQR-打印测试-A4.png'
await fs.mkdir('out/demo', { recursive: true })
await sharp({ create: { width: A4W, height: A4H, channels: 3, background: '#ffffff' } })
  .composite(composites)
  .png({ compressionLevel: 9 })
  .toFile(out)

console.log(JSON.stringify({
  ok: true, out, page: `${A4W}x${A4H} (A4 @${DPI}dpi)`,
  ladder: LADDER_ROWS.flat().map((w) => `${w}mm`), stock: `${STOCK_COLS * stockRows} x ${STOCK_MM}mm`,
  bottomUsed: `${y}/${A4H}px`, id,
}, null, 2))
