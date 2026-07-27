// Builds the decisive test set for the one assumption AIQR rests on:
//
//   "A vision model cannot decode a QR matrix, but it CAN read the caption —
//    so the caption is what makes the physical world legible to an agent."
//
// Every design choice downstream (three lines, the AIQR: sentinel, plain vs matrix type)
// is a guess until this is measured. Four arms, one variable each:
//
//   ctrl  bare QR, no caption          — can a model do anything at all today?
//   a     QR + URL only                — current common practice, the real baseline
//   b     QR + AIQR caption, plain     — the proposal
//   c     QR + AIQR caption, matrix    — the branding variant
//
// Each arm is emitted clean (1024px) and as a simulated phone photo, because the caption
// only matters if it survives the way people actually capture labels.
//
// Run: node scripts/gen-decisive-test.mjs

import fs from 'node:fs/promises'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { render } from '../src/render.mjs'
import * as AiqrId from '../src/aiqr-id.mjs'

const DIR = 'out/decisive-test'
const URL = 'https://aiqr.cc/m/7F92A'
const SUMMARY = '美的智能空调 KFR-35GW | 说明书+Agent'
const ID = await AiqrId.fromUrl(URL)

/** Simulate a hand-held phone photo of a printed sticker: downscale, slight blur, JPEG, mild tilt. */
async function asPhoto (png) {
  return sharp(png)
    .resize({ width: 720 })
    .rotate(1.5, { background: '#f2f0ec' })
    .modulate({ brightness: 0.96 })
    .blur(0.6)
    .jpeg({ quality: 55 })
    .toBuffer()
}

/** Baseline arms are not AIQR output, so they are built here rather than in the renderer. */
async function baseline ({ caption, px = 1024 }) {
  const qr = QRCode.create(URL, { errorCorrectionLevel: 'M' })
  const n = qr.modules.size
  const quiet = 4
  const total = n + quiet * 2
  const m = Math.floor((px - Math.round(px * 0.06) * 2) / total)
  const drawn = m * total
  const x = Math.round(px / 2 - drawn / 2)
  const y = Math.round(px * 0.06)
  const rects = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.data[r * n + c]) rects.push(`<rect x="${x + (c + quiet) * m}" y="${y + (r + quiet) * m}" width="${m}" height="${m}"/>`)
    }
  }
  const capH = caption ? Math.round(px * 0.11) : Math.round(px * 0.02)
  const h = y + drawn + capH
  const text = caption
    ? `<text x="${Math.round(px * 0.06)}" y="${y + drawn + Math.round(px * 0.072)}" font-family="Consolas,monospace" font-size="${px * 0.036}" fill="#444">${caption}</text>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${h}"><rect width="${px}" height="${h}" fill="#fff"/><g fill="#000" shape-rendering="crispEdges">${rects.join('')}</g>${text}</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

await fs.mkdir(DIR, { recursive: true })

const arms = [
  { key: 'ctrl', desc: 'bare QR, no caption', png: await baseline({ caption: null }) },
  { key: 'a', desc: 'QR + URL only (current practice)', png: await baseline({ caption: URL }) },
  { key: 'b', desc: 'QR + AIQR caption, plain type', png: (await render({ url: URL, summary: SUMMARY, id: ID, style: 'plain', px: 1024 })).png },
  { key: 'c', desc: 'QR + AIQR caption, matrix type', png: (await render({ url: URL, summary: 'MIDEA AIR CONDITIONER KFR-35GW MANUAL AGENT', id: ID, style: 'matrix', px: 1024 })).png },
]

for (const arm of arms) {
  await fs.writeFile(`${DIR}/${arm.key}-clean.png`, arm.png)
  await fs.writeFile(`${DIR}/${arm.key}-photo.jpg`, await asPhoto(arm.png))
  console.error(`✓ ${arm.key}  ${arm.desc}`)
}

await fs.writeFile(`${DIR}/ANSWER-KEY.json`, JSON.stringify({
  url: URL, id: ID, summary: SUMMARY,
  note: 'Ground truth for scoring. Do NOT paste this into the model under test.',
}, null, 2))

console.log(JSON.stringify({ ok: true, dir: DIR, arms: arms.length, files: arms.length * 2, id: ID }, null, 2))
