// Builds a blinded reading sheet for the arm that actually matters: a vision model.
//
// Tesseract segments glyphs and reads them one at a time. A vision model reads a label the
// way a person does — whole, in context, with priors. Those are different failure modes, so
// the confusion matrix from scripts/ocr-confusion.mjs does not transfer. This sheet measures
// the second one directly.
//
// BLINDING: identifiers are derived from SHA-256 of salted URLs and are NEVER printed to
// stdout. The answer key goes to a file. Whoever reads the sheet must record their reading
// BEFORE opening the key — otherwise the result is worth nothing, because the scorer knowing
// the answer is exactly the bias this arm exists to avoid.
//
// Run: node scripts/gen-vision-sheet.mjs

import fs from 'node:fs/promises'
import sharp from 'sharp'
import * as ID from '../src/aiqr-id.mjs'

const DIR = 'out/vision'
const MONO = 'Consolas,Menlo,DejaVu Sans Mono,monospace'

// A degradation ladder from "printed label, good photo" down to "barely worth trying".
const LADDER = [
  { row: 1, label: 'clean', scale: 1.00, apply: (s) => s },
  { row: 2, label: 'photo', scale: 0.55, apply: (s) => s.rotate(1.5, { background: '#fff' }).jpeg({ quality: 70 }) },
  { row: 3, label: 'small', scale: 0.34, apply: (s) => s.jpeg({ quality: 60 }) },
  { row: 4, label: 'blurred', scale: 0.40, apply: (s) => s.blur(1.5) },
  { row: 5, label: 'faded', scale: 0.36, apply: (s) => s.linear(0.42, 100).blur(0.7) },
  { row: 6, label: 'ink-spread', scale: 0.32, apply: (s) => s.blur(1.0).linear(1.9, -75) },
  { row: 7, label: 'tiny+jpeg', scale: 0.22, apply: (s) => s.jpeg({ quality: 30 }) },
  { row: 8, label: 'worn', scale: 0.24, apply: (s) => s.rotate(-3, { background: '#fff' }).blur(1.2).linear(0.7, 50).jpeg({ quality: 35 }) },
]

const strip = async (text, cond, width = 1100) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="96">
<rect width="${width}" height="96" fill="#fff"/>
<text x="24" y="66" font-family="${MONO}" font-size="58" font-weight="700" letter-spacing="2" fill="#000">${text}</text>
</svg>`
  const base = await sharp(Buffer.from(svg)).png().toBuffer()
  const shrunk = cond.scale === 1 ? sharp(base) : sharp(base).resize({ width: Math.round(width * cond.scale) })
  const degraded = await cond.apply(shrunk).png().toBuffer()
  // Blow every row back up to a common width so the sheet is uniform and the model is not
  // cued by physical size — the information loss already happened, upscaling adds nothing.
  return sharp(degraded).resize({ width, height: 96, fit: 'fill', kernel: 'nearest' }).png().toBuffer()
}

await fs.mkdir(DIR, { recursive: true })

const SALT = 'vision-sheet-2026-07-27'
const key = []
const rows = []

for (const cond of LADDER) {
  const id = await ID.fromUrl(`https://blind.example/${SALT}/${cond.row}`)
  key.push({ row: cond.row, condition: cond.label, truth: id })
  const img = await strip(`AIQR:${id}`, cond)
  const labelSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="96">
<rect width="140" height="96" fill="#fff"/>
<text x="20" y="62" font-family="${MONO}" font-size="42" font-weight="700" fill="#888">${cond.row}</text>
</svg>`
  const labelPng = await sharp(Buffer.from(labelSvg)).png().toBuffer()
  rows.push(await sharp({ create: { width: 1240, height: 96, channels: 3, background: '#fff' } })
    .composite([{ input: labelPng, left: 0, top: 0 }, { input: img, left: 140, top: 0 }])
    .png().toBuffer())
}

const H = 96 * rows.length + 40
const sheet = await sharp({ create: { width: 1240, height: H, channels: 3, background: '#fff' } })
  .composite(rows.map((input, i) => ({ input, left: 0, top: 20 + i * 96 })))
  .png().toBuffer()

await fs.writeFile(`${DIR}/sheet.png`, sheet)
await fs.writeFile(`${DIR}/ANSWER-KEY.json`, JSON.stringify({
  salt: SALT,
  warning: 'Do not open until the reading has been written down.',
  key,
}, null, 2))

// Deliberately does not echo the identifiers.
console.log(JSON.stringify({ ok: true, sheet: `${DIR}/sheet.png`, rows: LADDER.length, key: `${DIR}/ANSWER-KEY.json` }, null, 2))
