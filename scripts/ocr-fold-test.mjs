// Is the fold table earning its place?
//
// FOLD maps out-of-alphabet characters onto their presumed intended member. Every entry is
// a guess about optics that scripts/ocr-confusion.mjs can now check. The stakes are not
// symmetric: a fold that guesses right costs nothing, but a fold that guesses WRONG turns a
// cheap erasure (position known, parity handles it) into a silent substitution (position
// unknown, parity budget spent, no signal). So an unevidenced fold is not neutral.
//
// Run: node scripts/ocr-fold-test.mjs

import sharp from 'sharp'
import { createWorker, PSM } from 'tesseract.js'
import * as ID from '../src/aiqr-id.mjs'
import fs from 'node:fs/promises'

const FONTS = ['Consolas', 'Courier New', 'Arial', 'Verdana']
const CONDITIONS = [
  { label: 'clean', scale: 1.00, apply: (s) => s },
  { label: 'tiny', scale: 0.18, apply: (s) => s },
  { label: 'blur+', scale: 0.30, apply: (s) => s.blur(1.8) },
  { label: 'faded', scale: 0.35, apply: (s) => s.linear(0.40, 105).blur(0.6) },
  { label: 'phone-cw', scale: 0.26, apply: (s) => s.rotate(3, { background: '#fff' }).blur(0.7).jpeg({ quality: 45 }) },
  { label: 'phone-ccw', scale: 0.26, apply: (s) => s.rotate(-4, { background: '#fff' }).blur(0.6).jpeg({ quality: 45 }) },
  { label: 'worn', scale: 0.28, apply: (s) => s.blur(1.1).linear(0.7, 45).jpeg({ quality: 35 }) },
]

const svgLine = (t, family) => {
  const w = 44 * t.length + 60
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="110"><rect width="${w}" height="110" fill="#fff"/><text x="30" y="78" font-family="${family}" font-size="64" font-weight="600" fill="#000">${t}</text></svg>`
}

const ids = []
for (let i = 0; i < 25; i++) ids.push(await ID.fromUrl(`https://example.com/aiqr/${i}`))

// Capture every OCR read once, then replay the different fold tables over the same reads —
// otherwise engine nondeterminism would swamp the effect being measured.
const CACHE = 'out/ocr/fold-reads.json'
let reads = await fs.readFile(CACHE, 'utf8').then(JSON.parse).catch(() => null)
if (!reads) {
const worker = await createWorker('eng')
await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ' })
reads = []
for (const family of FONTS) {
  for (const id of ids) {
    const base = await sharp(Buffer.from(svgLine(id, family))).png().toBuffer()
    const bw = 44 * id.length + 60
    for (const cond of CONDITIONS) {
      const img = await cond.apply(cond.scale === 1 ? sharp(base) : sharp(base).resize({ width: Math.round(bw * cond.scale) })).png().toBuffer()
      const { data } = await worker.recognize(img)
      reads.push({ truth: id, text: data.text || '' })
    }
  }
}
await worker.terminate()
await fs.mkdir('out/ocr', { recursive: true })
await fs.writeFile(CACHE, JSON.stringify(reads))
}

const VARIANTS = {
  'current (16 entries, guessed)': ID.FOLD,
  'evidence-only (O→0)': { O: '0' },
  'data-corrected (O→0,4→C,G→C,S→3)': { O: '0', 4: 'C', G: 'C', S: '3' },
  'none (everything erases)': {},
  'total (+1,I,L→M: no erasures possible)': { ...ID.FOLD, 1: 'M', I: 'M', L: 'M' },
  'total (+1,I,L→J)': { ...ID.FOLD, 1: 'J', I: 'J', L: 'J' },
  'total (+1,I,L→T)': { ...ID.FOLD, 1: 'T', I: 'T', L: 'T' },
}

console.log(`replaying ${reads.length} identical OCR reads through each fold table:\n`)
for (const [label, fold] of Object.entries(VARIANTS)) {
  let correct = 0; let rejected = 0; let wrong = 0
  for (const r of reads) {
    const p = ID.parse(r.text, { fold })
    if (p.ok && p.id === r.truth) correct++
    else if (!p.ok) rejected++
    else wrong++
  }
  console.log(`${label.padEnd(34)} 正确 ${(correct / reads.length * 100).toFixed(1)}%  拒绝 ${(rejected / reads.length * 100).toFixed(1)}%  错误 ${wrong}`)
}
