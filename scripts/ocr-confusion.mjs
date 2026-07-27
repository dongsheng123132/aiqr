// Measures the OPTICAL properties the identifier spec currently only assumes.
//
// spec/aiqr-id-v1.0.md §2 picks its 17 symbols by typographic reasoning: cluster the
// 36 alphanumerics by what looks alike, keep one per cluster. §12.1 admits that reasoning
// has never been checked against a real OCR engine. This script does the checking.
//
// Two experiments:
//
//   A. CONFUSION MATRIX — every character, rendered in several label fonts and degraded
//      the way a photographed sticker is, read back one glyph at a time. Produces the
//      truth→prediction matrix that §2's clustering should have been derived from.
//
//   B. END-TO-END — real identifiers rendered and degraded the same way, read as strings,
//      then pushed through the actual parser. This is the number that matters: avoidance,
//      folding and parity are only worth anything in combination.
//
// Caveat that belongs in any conclusion drawn from this: Tesseract is ONE engine, and it is
// not the consumer AIQR targets. A vision model reads a label differently — with context,
// and without a character segmentation step. Arm B of docs/decisive-test.md covers that.
//
// Run: node scripts/ocr-confusion.mjs [--quick] [--json]

import fs from 'node:fs/promises'
import sharp from 'sharp'
import { createWorker, PSM } from 'tesseract.js'
import * as ID from '../src/aiqr-id.mjs'

const QUICK = process.argv.includes('--quick')
const ALL = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const OUT = 'out/ocr'

const FONTS = QUICK
  ? [{ label: 'Consolas', family: 'Consolas' }]
  : [
      { label: 'Consolas', family: 'Consolas' },
      { label: 'Courier New', family: 'Courier New' },
      { label: 'Arial', family: 'Arial' },
      { label: 'Verdana', family: 'Verdana' },
    ]

/**
 * Degradations a printed sticker actually suffers between the label and the model.
 *
 * These are graded on purpose. A confusion matrix measured only on clean, large glyphs
 * finds almost no confusions and would "prove" that every character is safe — the
 * measurement has to be taken where the failure actually lives. Scale factors are relative
 * to the glyph tile so the same ladder applies to single characters and to full strings.
 */
const CONDITIONS = QUICK
  ? [{ label: 'clean', scale: 1, apply: (s) => s }]
  : [
      { label: 'clean', scale: 1, apply: (s) => s },
      { label: 'small', scale: 0.30, apply: (s) => s },
      { label: 'tiny', scale: 0.18, apply: (s) => s },
      { label: 'blur', scale: 0.45, apply: (s) => s.blur(1.4) },
      { label: 'blur+', scale: 0.30, apply: (s) => s.blur(1.8) },
      { label: 'jpeg40', scale: 0.35, apply: (s) => s.jpeg({ quality: 40 }) },
      { label: 'jpeg20', scale: 0.24, apply: (s) => s.jpeg({ quality: 20 }) },
      { label: 'faded', scale: 0.35, apply: (s) => s.linear(0.40, 105).blur(0.6) },
      { label: 'ink-spread', scale: 0.30, apply: (s) => s.blur(0.9).linear(1.8, -70) },
      { label: 'phone-cw', scale: 0.26, apply: (s) => s.rotate(3, { background: '#fff' }).blur(0.7).jpeg({ quality: 45 }) },
      { label: 'phone-ccw', scale: 0.26, apply: (s) => s.rotate(-4, { background: '#fff' }).blur(0.6).jpeg({ quality: 45 }) },
      { label: 'worn', scale: 0.28, apply: (s) => s.blur(1.1).linear(0.7, 45).jpeg({ quality: 35 }) },
    ]

/** Apply a condition's downscale then its filter chain. */
const degrade = (png, cond, baseWidth) =>
  cond.apply(cond.scale === 1 ? sharp(png) : sharp(png).resize({ width: Math.max(12, Math.round(baseWidth * cond.scale)) })).png().toBuffer()

const svgGlyph = (ch, family) => `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="128">
<rect width="96" height="128" fill="#fff"/>
<text x="48" y="94" font-family="${family}" font-size="88" font-weight="600" text-anchor="middle" fill="#000">${ch}</text>
</svg>`

const svgLine = (text, family) => {
  const w = 44 * text.length + 60
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="110">
<rect width="${w}" height="110" fill="#fff"/>
<text x="30" y="78" font-family="${family}" font-size="64" font-weight="600" fill="#000">${text}</text>
</svg>`
}

const log = (...a) => console.error(...a)

const worker = await createWorker('eng')
await worker.setParameters({ tessedit_char_whitelist: ALL })

// ---------------------------------------------------------------------------
// A. Confusion matrix
// ---------------------------------------------------------------------------

await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_CHAR })

/** matrix[truth][predicted] = count; '?' means the engine returned nothing usable. */
const matrix = Object.fromEntries([...ALL].map((c) => [c, {}]))
let glyphN = 0

log(`arm A: ${ALL.length} chars x ${FONTS.length} fonts x ${CONDITIONS.length} conditions ...`)
for (const font of FONTS) {
  for (const ch of ALL) {
    const base = await sharp(Buffer.from(svgGlyph(ch, font.family))).png().toBuffer()
    for (const cond of CONDITIONS) {
      const img = await degrade(base, cond, 96)
      const { data } = await worker.recognize(img)
      const got = (data.text || '').replace(/[^0-9A-Z]/gi, '').toUpperCase()
      const pred = got.length === 1 ? got : '?'
      matrix[ch][pred] = (matrix[ch][pred] ?? 0) + 1
      glyphN++
    }
  }
  log(`  ${font.label} done (${glyphN} reads)`)
}

// Per-character accuracy and the confusion pairs that actually occurred.
const accuracy = {}
for (const ch of ALL) {
  const total = Object.values(matrix[ch]).reduce((a, b) => a + b, 0)
  accuracy[ch] = total ? (matrix[ch][ch] ?? 0) / total : 0
}

const pairs = []
for (const a of ALL) {
  const total = Object.values(matrix[a]).reduce((x, y) => x + y, 0) || 1
  for (const [b, n] of Object.entries(matrix[a])) {
    if (b === a || b === '?') continue
    pairs.push({ from: a, to: b, rate: n / total, n })
  }
}
pairs.sort((x, y) => y.rate - x.rate)

// ---------------------------------------------------------------------------
// Data-derived alphabet: largest symbol set with no confusable pair inside it
// ---------------------------------------------------------------------------

/** Symmetric confusion score: how often either character is read as the other. */
function conflictGraph (threshold) {
  const adj = Object.fromEntries([...ALL].map((c) => [c, new Set()]))
  for (const { from, to, rate } of pairs) {
    if (rate >= threshold && ALL.includes(to)) {
      adj[from].add(to)
      adj[to].add(from)
    }
  }
  return adj
}

/** Exact maximum independent set by branch and bound; 36 nodes is well within reach. */
function maxIndependentSet (adj, order) {
  let best = []
  const recurse = (i, chosen, banned) => {
    if (chosen.length + (order.length - i) <= best.length) return // bound
    if (i === order.length) {
      if (chosen.length > best.length) best = [...chosen]
      return
    }
    const v = order[i]
    if (!banned.has(v)) {
      const added = [...adj[v]].filter((n) => !banned.has(n))
      added.forEach((n) => banned.add(n))
      chosen.push(v)
      recurse(i + 1, chosen, banned)
      chosen.pop()
      added.forEach((n) => banned.delete(n))
    }
    recurse(i + 1, chosen, banned)
  }
  recurse(0, [], new Set())
  return best
}

// Prefer keeping characters the engine reads well, so ties break toward legibility.
const order = [...ALL].sort((a, b) => accuracy[b] - accuracy[a])
const derived = {}
for (const th of [0.02, 0.05, 0.10, 0.20]) {
  const set = maxIndependentSet(conflictGraph(th), order).sort()
  derived[th] = set.join('')
}

// ---------------------------------------------------------------------------
// B. End-to-end: does the full stack resolve a degraded identifier correctly?
// ---------------------------------------------------------------------------

await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })

const ids = []
for (let i = 0; i < (QUICK ? 6 : 25); i++) ids.push(await ID.fromUrl(`https://example.com/aiqr/${i}`))

const e2e = { total: 0, correct: 0, rejected: 0, wrong: 0, byCondition: {}, wrongCases: [] }
log(`arm B: ${ids.length} identifiers x ${FONTS.length} fonts x ${CONDITIONS.length} conditions ...`)
for (const font of FONTS) {
  for (const id of ids) {
    const base = await sharp(Buffer.from(svgLine(id, font.family))).png().toBuffer()
    for (const cond of CONDITIONS) {
      const img = await degrade(base, cond, 44 * id.length + 60)
      const { data } = await worker.recognize(img)
      const r = ID.parse(data.text || '')
      const slot = (e2e.byCondition[cond.label] ??= { total: 0, correct: 0, rejected: 0, wrong: 0 })
      e2e.total++; slot.total++
      if (r.ok && r.id === id) { e2e.correct++; slot.correct++ } else if (!r.ok) { e2e.rejected++; slot.rejected++ } else {
        e2e.wrong++; slot.wrong++
        e2e.wrongCases.push({ font: font.label, cond: cond.label, truth: id, got: r.id, raw: (data.text || '').trim(), status: r.status })
      }
    }
  }
  log(`  ${font.label} done`)
}

await worker.terminate()

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const CURRENT = ID.ALPHABET
const inCurrent = (c) => CURRENT.includes(c)
// Confusion pairs that survive INSIDE the shipped alphabet are the spec's real exposure.
const internalPairs = pairs.filter((p) => inCurrent(p.from) && inCurrent(p.to) && p.rate >= 0.02)
// Pairs the spec excluded that the data says were never actually confusable.
const foldedButFine = Object.entries(ID.FOLD)
  .filter(([from]) => ALL.includes(from))
  .filter(([from, to]) => !pairs.some((p) => p.rate >= 0.02 && ((p.from === from && p.to === to) || (p.from === to && p.to === from))))

const report = {
  generatedBy: 'scripts/ocr-confusion.mjs',
  engine: 'tesseract.js (eng)',
  caveat: 'One engine, isolated-glyph segmentation. Not a vision model. See docs/decisive-test.md for that arm.',
  samples: { glyphReads: glyphN, e2eReads: e2e.total, fonts: FONTS.map((f) => f.label), conditions: CONDITIONS.map((c) => c.label) },
  currentAlphabet: CURRENT,
  accuracy,
  worstCharacters: [...ALL].sort((a, b) => accuracy[a] - accuracy[b]).slice(0, 10).map((c) => ({ char: c, accuracy: +accuracy[c].toFixed(3) })),
  topConfusions: pairs.slice(0, 25).map((p) => ({ ...p, rate: +p.rate.toFixed(3) })),
  internalConfusions: internalPairs.map((p) => ({ ...p, rate: +p.rate.toFixed(3) })),
  foldPairsDataDoesNotSupport: foldedButFine.map(([from, to]) => `${from}→${to}`),
  dataDerivedAlphabets: derived,
  endToEnd: e2e,
}

await fs.mkdir(OUT, { recursive: true })
await fs.writeFile(`${OUT}/confusion.json`, JSON.stringify(report, null, 2))

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`\n=== A. 混淆矩阵 (${glyphN} 次单字识别) ===`)
  console.log(`最易错的字符: ${report.worstCharacters.map((w) => `${w.char}(${(w.accuracy * 100).toFixed(0)}%)`).join(' ')}`)
  console.log(`\n最高频混淆对:`)
  for (const p of report.topConfusions.slice(0, 15)) {
    const mark = inCurrent(p.from) && inCurrent(p.to) ? '  ⚠ 两者都在现行字符集内' : ''
    console.log(`  ${p.from} → ${p.to}   ${(p.rate * 100).toFixed(1)}%${mark}`)
  }
  console.log(`\n现行 17 符字符集内部残留的混淆对: ${internalPairs.length ? internalPairs.map((p) => `${p.from}/${p.to}`).join(' ') : '（无）'}`)
  console.log(`数据不支持的折叠对: ${report.foldPairsDataDoesNotSupport.join(' ') || '（无，全部有数据支撑）'}`)
  console.log(`\n数据推导的最大安全字符集:`)
  for (const [th, set] of Object.entries(derived)) {
    console.log(`  阈值 ${(+th * 100).toFixed(0)}%: ${set.length} 符  ${set}`)
  }
  console.log(`  现行      : ${CURRENT.length} 符  ${CURRENT}`)
  console.log(`\n=== B. 端到端 (${e2e.total} 次整串识别) ===`)
  console.log(`  正确解析: ${e2e.correct} (${(e2e.correct / e2e.total * 100).toFixed(1)}%)`)
  console.log(`  正确拒绝: ${e2e.rejected} (${(e2e.rejected / e2e.total * 100).toFixed(1)}%)`)
  console.log(`  解析错误: ${e2e.wrong} (${(e2e.wrong / e2e.total * 100).toFixed(1)}%)   ← 必须为 0`)
  for (const [c, s] of Object.entries(e2e.byCondition)) {
    console.log(`    ${c.padEnd(8)} 正确 ${String(s.correct).padStart(3)}/${s.total}  拒绝 ${String(s.rejected).padStart(3)}  错误 ${s.wrong}`)
  }
  console.log(`\n完整报告: ${OUT}/confusion.json`)
}

process.exit(e2e.wrong === 0 ? 0 : 1)
