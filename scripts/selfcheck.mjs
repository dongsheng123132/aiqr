// Self-check: proves the AIQR caption does not cost us the thing that already works.
//
// The whole standard rests on one promise (spec §3.1): adding an AI-readable caption must not
// make the QR any harder for an ordinary scanner. So we decode every generated label back with
// an independent decoder (jsQR — not the encoder we used), including under the degradations a
// real photo suffers: downscaling, JPEG artefacts, and sensor noise.
//
// Identifier-string properties are NOT tested here — they live in scripts/test-id.mjs, which
// is the executable half of spec/aiqr-id-v1.1.md.
//
// Run: node scripts/selfcheck.mjs [--json]

import jsQR from 'jsqr'
import sharp from 'sharp'
import { render } from '../src/render.mjs'
import * as ID from '../src/aiqr-id.mjs'
import { parseCaption } from '../src/parse.mjs'
import { validate, REL, ATTR_ACTION_ID } from '../src/linkset.mjs'

const json = process.argv.includes('--json')
const results = []
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  if (!json) console.log(`${ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${name}${detail ? `  ${detail}` : ''}`)
}

/** Decode a PNG buffer with an independent decoder. */
async function decode (png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const r = jsQR(new Uint8ClampedArray(data), info.width, info.height)
  return r?.data ?? null
}

const CASES = [
  { label: 'short url + CJK summary', url: 'https://aiqr.cc/m/7F92A', summary: '美的智能空调 KFR-35GW | 说明书+Agent' },
  { label: 'long url', url: 'https://support.midea.com/products/kfr-35gw-n8xhc3/aiqr?lang=zh-CN&rev=2026', summary: '美的智能空调 KFR-35GW' },
  { label: 'ascii summary, matrix style', url: 'https://aiqr.cc/m/PRN01', summary: 'HP LASERJET M404 MANUAL AGENT', style: 'matrix' },
  { label: 'very long summary (must shrink, not clip)', url: 'https://aiqr.cc/m/LONG1', summary: '深圳市某某科技有限公司工业级激光打印设备 LJ-9000X 型号说明书与远程诊断代理入口' },
]

// --- 1. Encode -> independent decode, at full size ---
const generated = []
for (const cse of CASES) {
  const out = await render({ url: cse.url, summary: cse.summary, id: await ID.fromUrl(cse.url), style: cse.style ?? 'plain', px: 1024 })
  generated.push({ cse, out })
  const got = await decode(out.png)
  record(`decode @1024px — ${cse.label}`, got === cse.url, got === cse.url ? '' : `got ${JSON.stringify(got)}`)
}

// --- 2. Degradation sweep: the label as a phone actually photographs it ---
for (const { cse, out } of generated) {
  for (const w of [512, 320, 240]) {
    const small = await sharp(out.png).resize({ width: w }).png().toBuffer()
    const got = await decode(small)
    record(`decode @${w}px wide — ${cse.label}`, got === cse.url, got === cse.url ? '' : 'FAILED')
  }
  // JPEG at quality 40 plus blur — a bad phone photo of a printed sticker.
  const nasty = await sharp(out.png).resize({ width: 480 }).blur(0.8).jpeg({ quality: 40 }).toBuffer()
  const got = await decode(await sharp(nasty).png().toBuffer())
  record(`decode @480px jpeg-q40 + blur — ${cse.label}`, got === cse.url, got === cse.url ? '' : 'FAILED')
}

// --- 3. Caption parser survives realistic, messy vision output ---
{
  const real = await ID.fromUrl('https://aiqr.cc/m/7F92A')
  const messy = `Here is what I see in the image:\n\n美的智能空调 KFR-35GW | 说明书+Agent\nhttps://aiqr.cc/m/7F92A\nAIQR: ${real}\n`
  const p = parseCaption(messy)
  record('parse messy vision output', p.id === real && p.urls[0] === 'https://aiqr.cc/m/7F92A' && p.idStatus === 'valid', `id=${p.id}`)
  record('parse recovers the summary line', p.summary === '美的智能空调 KFR-35GW | 说明书+Agent', p.summary ?? '—')

  // One OCR slip: the identifier must repair, and must be flagged as repaired.
  const flat = real.replace(/-/g, '')
  const slipped = flat.slice(0, 5) + ID.ALPHABET[(ID.ALPHABET.indexOf(flat[5]) + 4) % ID.P] + flat.slice(6)
  const p2 = parseCaption(messy.replace(real, slipped))
  record('single OCR slip repairs and is flagged', p2.id === real && p2.idStatus === 'repaired', `${p2.idStatus}`)
}

// --- 4. Linkset validator rejects what it should ---
{
  const ctx = (extra = {}) => ({
    linkset: [{
      anchor: 'https://id.gs1.org/01/09506000134352',
      description: 'a thing',
      'https://gs1.org/voc/instructions': [{ href: 'https://a.b/c', title: 't' }],
      ...extra,
    }],
  })
  const act = (id, title = 'A') => ({ href: 'https://a.b/x', title, [ATTR_ACTION_ID]: [id] })

  record('accepts a minimal valid linkset', validate(ctx()).ok)
  record('rejects a non-array linkset member', !validate({ linkset: {} }).ok)
  record('rejects a context with links but no anchor',
    !validate({ linkset: [{ description: 'd', 'https://gs1.org/voc/pip': [{ href: 'https://a.b/c' }] }] }).ok)
  record('allows the anchorless metadata block GS1 uses',
    validate({ linkset: [{ creatorName: 'x' }, ctx().linkset[0]] }).ok)
  record('rejects a missing description', !validate({ linkset: [{ anchor: 'https://a.b/c' }] }).ok)
  record('rejects http (non-TLS) hrefs',
    !validate(ctx({ 'https://gs1.org/voc/pip': [{ href: 'http://a.b/c' }] })).ok)
  record('rejects an action without a stable actionId',
    !validate(ctx({ [REL.action]: [{ href: 'https://a.b/x', title: 'A' }] })).ok)
  record('rejects duplicate action ids',
    !validate(ctx({ [REL.action]: [act('a'), act('a', 'B')] })).ok)
  record('accepts distinct action ids', validate(ctx({ [REL.action]: [act('a'), act('b')] })).ok)
  record('warns when an agent surface declares no safety',
    validate(ctx({ [REL.action]: [act('a')] })).warnings.some((w) => w.includes('safety')))
  record('accepts an arbitrary URI as a relation type (RFC 9264 §4.2.1)',
    validate(ctx({ 'https://example.org/voc/custom': [{ href: 'https://a.b/c' }] })).ok)
}

const passed = results.filter((r) => r.ok).length
if (json) console.log(JSON.stringify({ ok: passed === results.length, passed, total: results.length, results }, null, 2))
else console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
