// Exhaustive property tests for the AIQR identifier string.
//
// Every quantitative claim in spec/aiqr-id-v1.1.md is produced by this file. Nothing goes
// into the spec that is not measured here — including the limitations.
//
// Run: node scripts/test-id.mjs [--json]

import * as ID from '../src/aiqr-id.mjs'

const json = process.argv.includes('--json')
const out = []
const rec = (name, ok, detail = '') => {
  out.push({ name, ok, detail })
  if (!json) console.log(`${ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m'} ${name}${detail ? `  ${detail}` : ''}`)
}

const A = ID.ALPHABET
const toWord = (id) => [...id.replace(/-/g, '')].map((c) => A.indexOf(c))
const toStr = (word) => ID.format(word)
const BLANK = 'I' // outside both alphabet and fold map: a true erasure

const samples = []
for (let i = 0; i < 80; i++) samples.push(await ID.fromUrl(`https://example.com/p/${i}`))

// --- 1. Structure ------------------------------------------------------------
{
  rec('alphabet size is prime and equals P', A.length === ID.P && [2, 3, 5, 7, 11, 13].every((d) => ID.P % d !== 0))
  rec('alphabet has no duplicate symbols', new Set(A).size === A.length)
  rec('no alphabet member is also a fold source', !Object.keys(ID.FOLD).some((k) => A.includes(k)))
  rec('every fold target is in the alphabet', Object.values(ID.FOLD).every((v) => A.includes(v)))
  rec('word is shorter than P (positions stay distinct mod P)', ID.LENGTH < ID.P)
  rec(`canonical shape is ${ID.SENTINEL}${'X'.repeat(ID.GROUP)}${`-${'X'.repeat(ID.GROUP)}`.repeat(ID.LENGTH / ID.GROUP - 1)}`,
    ID.DATA + ID.CHECK === ID.LENGTH, `${ID.DATA} data + ${ID.CHECK} check`)
}

// --- 2. Round trip -----------------------------------------------------------
{
  let bad = 0
  for (const id of samples) {
    const r = ID.parse(ID.withSentinel(id))
    if (!(r.ok && r.status === 'valid' && r.id === id)) bad++
  }
  rec('derived IDs parse as valid', bad === 0, `${samples.length - bad}/${samples.length}`)
  rec('derivation is deterministic', (await ID.fromUrl('https://a.example/x')) === (await ID.fromUrl('https://a.example/x')))
  rec('trailing slash + case are canonicalised',
    (await ID.fromUrl('https://A.Example/X/')) === (await ID.fromUrl('https://a.example/x')))
  rec('distinct URLs give distinct IDs', new Set(samples).size === samples.length)
}

// --- 3. Single substitution: located and repaired ----------------------------
{
  let tried = 0
  let fixed = 0
  let misfixed = 0
  for (const id of samples) {
    const word = toWord(id)
    for (let p = 0; p < word.length; p++) {
      for (let v = 0; v < ID.P; v++) {
        if (v === word[p]) continue
        tried++
        const m = [...word]
        m[p] = v
        const r = ID.parse(toStr(m))
        if (r.ok && r.id === id) fixed++
        else if (r.ok && r.id !== id) misfixed++
      }
    }
  }
  rec('single substitution repaired to the original', fixed === tried, `${fixed}/${tried}`)
  rec('single substitution never repaired to a WRONG id', misfixed === 0, `${misfixed} mis-repairs`)
}

// --- 4. Erasures -------------------------------------------------------------
{
  for (const k of [1, 2]) {
    let tried = 0
    let ok = 0
    const pool = k === 1 ? samples : samples.slice(0, k === 2 ? 30 : 12)
    for (const id of pool) {
      const chars = [...id.replace(/-/g, '')]
      const idx = []
      const walk = (start, acc) => {
        if (acc.length === k) { idx.push([...acc]); return }
        for (let i = start; i < chars.length; i++) walk(i + 1, [...acc, i])
      }
      walk(0, [])
      for (const positions of idx) {
        tried++
        const c = [...chars]
        for (const p of positions) c[p] = BLANK
        const r = ID.parse(c.join(''))
        if (r.ok && r.id === id) ok++
      }
    }
    rec(`${k} unreadable character${k > 1 ? 's' : ''} recovered exactly`, ok === tried, `${ok}/${tried}`)
  }

  // 3 erasures would consume all three parity equations, leaving nothing to verify the
  // solve with — it could never fail, so it must not be attempted. See MAX_ERASURES.
  for (const k of [3, 4]) {
    let tried = 0
    let rejected = 0
    for (const id of samples.slice(0, 20)) {
      const chars = [...id.replace(/-/g, '')]
      for (let p = 0; p + k - 1 < chars.length; p++) {
        tried++
        const c = [...chars]
        for (let d = 0; d < k; d++) c[p + d] = BLANK
        if (!ID.parse(c.join('')).ok) rejected++
      }
    }
    rec(`${k} unreadable characters rejected, never guessed`, rejected === tried, `${rejected}/${tried}`)
  }
}

// --- 5. Transposition --------------------------------------------------------
{
  let tried = 0
  let handled = 0
  for (const id of samples) {
    const word = toWord(id)
    for (let p = 0; p < word.length; p++) {
      for (let q = p + 1; q < word.length; q++) {
        if (word[p] === word[q]) continue
        tried++
        const m = [...word]
        ;[m[p], m[q]] = [m[q], m[p]]
        const r = ID.parse(toStr(m))
        if (!r.ok || r.id === id) handled++
      }
    }
  }
  rec('no transposition ever resolves to a wrong id', handled === tried, `${handled}/${tried}`)
}

// --- 6. Folding --------------------------------------------------------------
{
  let tried = 0
  let ok = 0
  for (const [from, to] of Object.entries(ID.FOLD)) {
    for (const id of samples.slice(0, 25)) {
      const chars = [...id.replace(/-/g, '')]
      const p = chars.indexOf(to)
      if (p < 0) continue
      tried++
      const c = [...chars]
      c[p] = from
      const r = ID.parse(c.join(''))
      if (r.ok && r.status === 'valid' && r.id === id && r.folds.length === 1) ok++
    }
  }
  rec('every fold pair recovers WITHOUT spending parity', ok === tried, `${ok}/${tried} over ${Object.keys(ID.FOLD).length} pairs`)

  // A fold plus a real error must still be repairable: folding must not consume the budget.
  let t2 = 0
  let ok2 = 0
  for (const id of samples.slice(0, 25)) {
    const chars = [...id.replace(/-/g, '')]
    const p = chars.indexOf('0')
    if (p < 0) continue
    for (let q = 0; q < chars.length; q++) {
      if (q === p) continue
      t2++
      const c = [...chars]
      c[p] = 'O'
      c[q] = A[(A.indexOf(c[q]) + 5) % ID.P]
      const r = ID.parse(c.join(''))
      if (r.ok && r.id === id) ok2++
    }
  }
  rec('fold + one real error still repairs', ok2 === t2, `${ok2}/${t2}`)
}

// --- 7. Formatting tolerance -------------------------------------------------
{
  const id = samples[0]
  const flat = id.replace(/-/g, '')
  const g = (i) => flat.slice(i * 4, i * 4 + 4)
  const variants = {
    'canonical form': ID.withSentinel(id),
    'lower case': ID.withSentinel(id).toLowerCase(),
    'no hyphens': `AIQR:${flat}`,
    'spaces instead of hyphens': `AIQR: ${g(0)} ${g(1)} ${g(2)} ${g(3)}`,
    'full-width colon': `AIQR：${id}`,
    'em dashes': `AIQR:${g(0)}—${g(1)}—${g(2)}—${g(3)}`,
    'embedded in a sentence': `The label at the bottom reads AIQR:${id} above the barcode.`,
    'multi-line vision output': `美的智能空调 KFR-35GW\nhttps://aiqr.cc/m/7F92A\nAIQR: ${id}\n`,
    'no sentinel at all': id,
    'leading/trailing junk': `>>> ${ID.withSentinel(id)} <<<`,
  }
  for (const [name, text] of Object.entries(variants)) {
    const r = ID.parse(text)
    rec(`tolerates ${name}`, r.ok && r.id === id && r.status === 'valid', r.ok ? r.id : r.reason)
  }
  rec('rejects a too-short token', !ID.parse('AIQR:23AC-5H8M').ok)
  rec('rejects random noise', !ID.parse('AIQR:HELLO WORLD THIS IS NOT AN ID').ok)
}

// --- 8. Measured limits (these numbers go into the spec verbatim) ------------
{
  let tried = 0
  let rejected = 0
  let silentWrong = 0
  for (const id of samples.slice(0, 40)) {
    const word = toWord(id)
    for (let p = 0; p < word.length; p++) {
      for (let q = p + 1; q < word.length; q++) {
        for (const dv of [1, 5, 11]) {
          tried++
          const m = [...word]
          m[p] = (m[p] + dv) % ID.P
          m[q] = (m[q] + dv * 3) % ID.P
          const r = ID.parse(toStr(m))
          if (!r.ok) rejected++
          else if (r.id !== id) silentWrong++
        }
      }
    }
  }
  const wrongPct = (silentWrong / tried * 100)
  rec(`2 substitutions: ${(rejected / tried * 100).toFixed(1)}% rejected, ${wrongPct.toFixed(1)}% mis-repaired`,
    wrongPct < 10, `n=${tried} — spec §8 states this verbatim`)

  const bits = Math.log2(ID.P) * ID.DATA
  const birthday = (b, p) => Math.round(Math.sqrt(2 * 2 ** b * p))
  rec(`capacity ${bits.toFixed(1)} bits (${(ID.P ** ID.DATA).toExponential(2)} ids)`, true)
  rec(`collision risk: 1% at ~${birthday(bits, 0.01).toLocaleString()} ids, 50% at ~${birthday(bits, 0.5).toLocaleString()}`, true)
}

const passed = out.filter((r) => r.ok).length
if (json) console.log(JSON.stringify({ ok: passed === out.length, passed, total: out.length, results: out }, null, 2))
else console.log(`\n${passed}/${out.length} passed`)
process.exit(passed === out.length ? 0 : 1)
