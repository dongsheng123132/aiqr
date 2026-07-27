// Renders an AIQR label: an ordinary QR code with a human- and machine-readable
// caption block beneath it. The QR itself is untouched and fully standard — every
// phone, WeChat, Alipay and warehouse scanner reads it exactly as before (spec §3.1).
// Everything AI-specific lives in the caption.

import QRCode from 'qrcode'
import sharp from 'sharp'
import * as font from './font5x7.mjs'

const SANS = 'Microsoft YaHei,PingFang SC,Noto Sans CJK SC,Segoe UI,Helvetica,Arial,sans-serif'
// Spec §3.4 says the caption SHOULD be set in OCR-B (ISO 1073-2) — a face designed for
// machine reading in 1968 and already used for the digits under a UPC barcode. It is not
// installed on most systems, so it leads a stack that degrades to ordinary monospace.
const MONO = 'OCR B,OCRB,OCR-B,Consolas,Menlo,DejaVu Sans Mono,monospace'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Rough advance width in em. CJK and full-width punctuation occupy a full em. */
const isWide = (ch) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch)

function emWidth (text, narrowEm) {
  let w = 0
  for (const ch of text) w += isWide(ch) ? 1.0 : narrowEm
  return w
}

/**
 * Shrink `size` until `text` fits `maxWidth`, but never below `floor` — past that the
 * caption stops being readable at arm's length and a truncated summary beats a tiny one.
 */
function fitSize (text, maxWidth, size, narrowEm, floor) {
  const w = emWidth(text, narrowEm)
  if (w === 0) return size
  return Math.max(floor, Math.min(size, maxWidth / w))
}

/**
 * Draw the QR module matrix as SVG rects, with the mandatory 4-module quiet zone.
 *
 * Module size is snapped to a whole number of pixels and the whole matrix to integer
 * coordinates. This is not cosmetic: at fractional module sizes the rasteriser antialiases
 * every module edge, and on denser symbols (v5+) the resulting grey fringes defeat real
 * decoders even at high resolution — verified against jsQR in scripts/selfcheck.mjs.
 * Snapping costs a few pixels of size and buys exact black/white edges.
 */
function qrSvg (text, ec, maxSize, centreX, top) {
  const qr = QRCode.create(text, { errorCorrectionLevel: ec })
  const n = qr.modules.size
  const quiet = 4 // modules; ISO/IEC 18004 requires >= 4
  const total = n + quiet * 2
  const m = Math.max(1, Math.floor(maxSize / total))
  const drawn = m * total
  const x = Math.round(centreX - drawn / 2)
  const y = Math.round(top)

  const rects = []
  for (let r = 0; r < n; r++) {
    for (let col = 0; col < n; col++) {
      if (qr.modules.data[r * n + col]) {
        rects.push(`<rect x="${x + (col + quiet) * m}" y="${y + (r + quiet) * m}" width="${m}" height="${m}"/>`)
      }
    }
  }
  return {
    svg: `<g fill="#000" shape-rendering="crispEdges">${rects.join('')}</g>`,
    version: qr.version,
    moduleCount: n,
    moduleSize: m,
    drawn,
    bottom: y + drawn,
  }
}

/**
 * @param {object} o
 * @param {string} o.url      payload encoded in the QR (also printed as line 2)
 * @param {string} o.summary  line 1 — what this thing is, in plain language
 * @param {string} o.id       line 3 — the AIQR ID, printed after the AIQR: sentinel
 * @param {'plain'|'matrix'} o.style caption typography
 * @param {number} o.px       output width in pixels
 * @param {'L'|'M'|'Q'|'H'} o.ec QR error correction level
 * @returns {Promise<{png: Buffer, meta: object, warnings: string[]}>}
 */
export async function render ({ url, summary, id, style = 'plain', px = 1024, ec = 'M' }) {
  const warnings = []
  const pad = Math.round(px * 0.06)
  const qr = qrSvg(url, ec, px - pad * 2, px / 2, pad)

  // Caption geometry. The summary is the largest line on purpose: it is the only line
  // that conveys meaning with zero network access, so it must survive the worst photo.
  // Each line auto-shrinks to stay inside the margins rather than running off the edge —
  // a clipped URL or ID is unrecoverable, and OCR gives no hint that it was clipped.
  const maxW = px - pad * 2
  const sSum = fitSize(summary, maxW, px * 0.048, 0.56, px * 0.028)
  const sUrl = fitSize(url, maxW, px * 0.036, 0.6, px * 0.02)
  const sId = fitSize(`AIQR:${id}`, maxW, px * 0.044, 0.64, px * 0.026)
  const gap = px * 0.028
  const ruleY = qr.bottom + px * 0.035
  const y1 = ruleY + px * 0.055
  const y2 = y1 + sUrl + gap
  const y3 = y2 + sId + gap * 1.15
  const height = Math.round(y3 + px * 0.03)

  const lines = []
  const useMatrix = style === 'matrix'

  // Line 1 — summary. Matrix style cannot draw CJK, so it degrades to type rather than
  // dropping information. Losing the summary would defeat the whole point of the caption.
  if (useMatrix && font.canRender(summary)) {
    const scale = Math.min(sSum / font.GLYPH_H, (px - pad * 2) / font.measure(summary))
    lines.push(font.toSvgRects(summary.toUpperCase(), pad, y1 - sSum, scale))
  } else {
    if (useMatrix) warnings.push('summary contains characters outside the 5x7 font (CJK?) — rendered as type instead')
    lines.push(`<text x="${pad}" y="${y1}" font-family="${SANS}" font-size="${sSum}" font-weight="600" fill="#000">${esc(summary)}</text>`)
  }

  // Line 2 — the URL. Always type: OCR of URLs is well-trodden, dot-matrix slashes are not.
  lines.push(`<text x="${pad}" y="${y2}" font-family="${MONO}" font-size="${sUrl}" fill="#444">${esc(url)}</text>`)

  // Line 3 — sentinel + ID. The literal string "AIQR:" is what tells a vision model
  // "there is a machine contract here, go resolve it" (spec §4).
  const idText = `AIQR:${id}`
  if (useMatrix) {
    const scale = Math.min(sId / font.GLYPH_H, (px - pad * 2) / font.measure(idText))
    lines.push(font.toSvgRects(idText, pad, y3 - sId, scale))
  } else {
    lines.push(`<text x="${pad}" y="${y3}" font-family="${MONO}" font-size="${sId}" font-weight="700" letter-spacing="${px * 0.002}" fill="#000">${esc(idText)}</text>`)
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${height}" viewBox="0 0 ${px} ${height}">
<rect width="${px}" height="${height}" fill="#fff"/>
${qr.svg}
<rect x="${pad}" y="${ruleY}" width="${px - pad * 2}" height="${Math.max(1, px * 0.0025)}" fill="#000"/>
${lines.join('\n')}
</svg>`

  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer()
  return { png, svg, warnings, meta: { width: px, height, qrVersion: qr.version, qrModules: qr.moduleCount, qrModulePx: qr.moduleSize, ec, style } }
}
