// Does constraining the OCR engine to the AIQR alphabet help, and by how much?
//
// The confusion sweep let Tesseract choose from all 36 alphanumerics. But a parser that
// knows it is looking at an AIQR identifier can say so: Tesseract takes a character
// whitelist, and a vision model takes the same constraint in its prompt. If that closes
// most of the gap, it belongs in the spec as a normative implementation requirement —
// it costs nothing and no amount of alphabet tuning can substitute for it.
//
// Run: node scripts/ocr-whitelist-test.mjs

import sharp from 'sharp'
import { createWorker, PSM } from 'tesseract.js'
import * as ID from '../src/aiqr-id.mjs'

const ALL = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const FONTS = [
  { label: 'Consolas', family: 'Consolas' },
  { label: 'Courier New', family: 'Courier New' },
  { label: 'Arial', family: 'Arial' },
  { label: 'Verdana', family: 'Verdana' },
]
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

const worker = await createWorker('eng')
await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })

const run = async (whitelist, label) => {
  await worker.setParameters({ tessedit_char_whitelist: whitelist })
  const s = { correct: 0, rejected: 0, wrong: 0, total: 0 }
  for (const font of FONTS) {
    for (const id of ids) {
      const base = await sharp(Buffer.from(svgLine(id, font.family))).png().toBuffer()
      const bw = 44 * id.length + 60
      for (const cond of CONDITIONS) {
        const img = await cond.apply(cond.scale === 1 ? sharp(base) : sharp(base).resize({ width: Math.round(bw * cond.scale) })).png().toBuffer()
        const { data } = await worker.recognize(img)
        const r = ID.parse(data.text || '')
        s.total++
        if (r.ok && r.id === id) s.correct++
        else if (!r.ok) s.rejected++
        else s.wrong++
      }
    }
  }
  console.log(`${label.padEnd(28)} 正确 ${(s.correct / s.total * 100).toFixed(1)}%  拒绝 ${(s.rejected / s.total * 100).toFixed(1)}%  错误 ${s.wrong} (${(s.wrong / s.total * 100).toFixed(2)}%)   n=${s.total}`)
  return s
}

console.log('端到端，同一批图，只改 OCR 的字符白名单：\n')
const a = await run(ALL, '全部 36 字母数字')
const b = await run(ID.ALPHABET + '-', 'AIQR 17 符字符集')
await worker.terminate()
console.log(`\n正确率提升: ${((b.correct - a.correct) / a.total * 100).toFixed(1)} 个百分点`)
console.log(`错误解析: ${a.wrong} → ${b.wrong}`)
