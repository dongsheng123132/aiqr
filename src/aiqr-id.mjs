// AIQR Identifier String — reference implementation of spec/aiqr-id-v1.1.md
//
//   AIQR:XXXX-XXXX-XXXX-XXXX      13 data symbols + 3 check symbols
//
// Three mechanisms, in order of how much work they do:
//
//   1. AVOIDANCE — a 17-symbol alphabet holding at most one member of each visually
//      confusable cluster, so the common OCR mistakes cannot be spelled at all.
//   2. FOLDING   — characters outside the alphabet that have one unambiguous nearest
//      neighbour are mapped back before checking (O→0, S→5, B→8, …). Free repair,
//      costs no parity.
//   3. PARITY    — three check symbols over GF(17). A character we cannot fold is an
//      ERASURE: its position is known, and up to three are exactly recoverable. A
//      character that folded into the alphabet but was still wrong is an ERROR:
//      position unknown, one is locatable.
//
// Why three check symbols and not two: two can locate a single error, but then have
// nothing left to notice that the damage was actually worse. Measured on this alphabet,
// two check symbols mis-repair 68% of double errors into a different VALID id — which,
// for a label that resolves to a physical device, means confidently opening the wrong
// product. The third symbol pays for a consistency test that rejects instead of guessing.
//
// The alphabet size is prime on purpose: GF(17) arithmetic is plain `% 17`, so a
// conforming implementation needs no lookup tables in any language.

// ---------------------------------------------------------------------------
// Alphabet
// ---------------------------------------------------------------------------

/** 17 symbols; at most one per confusable cluster. Index = GF(17) value. */
export const ALPHABET = '0235689ACEHJMPTXY'
export const P = 17
export const SENTINEL = 'AIQR:'

export const LENGTH = 16
export const DATA = 13
export const CHECK = 3
export const GROUP = 4

/**
 * Characters outside the alphabet, mapped onto the alphabet member most likely intended.
 *
 * Measured against Tesseract (docs/ocr-measurement.md), the value of an entry turns out NOT
 * to be that it guesses right. It is that it keeps the character out of the erasure count.
 * A fold that guesses wrong becomes a single substitution, and a single substitution is
 * always repairable; three erasures are not repairable at all. So having an entry beats
 * having a correct entry — replacing this table with a data-corrected but sparser one made
 * end-to-end accuracy WORSE (74.1% → 66.9%), which is the opposite of what its author
 * expected when writing it.
 *
 * `1 I L` are deliberately absent. Folding them too would eliminate erasures entirely, and
 * measurement says that is where the danger is: with nothing ever erased, a garbage string
 * of the right length is judged by parity alone, and enough of it slips through to
 * reintroduce wrong resolutions (0 → 3 in the same 700-read sample) for +4 points of recall.
 * Leaving this cluster unfoldable is what keeps that trade off the table.
 */
export const FOLD = {
  O: '0', D: '0', Q: '0',
  G: '6',
  S: '5',
  Z: '2',
  B: '8',
  U: 'Y', V: 'Y',
  N: 'M', W: 'M',
  F: 'E',
  R: 'P',
  K: 'X',
  4: 'A',
  7: 'T',
}

const CHECK_POSITIONS = Array.from({ length: CHECK }, (_, k) => DATA + k)

/**
 * How many erasures we are willing to solve for. Strictly fewer than CHECK, and that
 * strictness is the whole point: solving for k erasures consumes k of the 3 parity
 * equations, leaving 3−k to verify the answer. At k = 3 there is nothing left to verify
 * with, so the solve ALWAYS "succeeds" — it is not a repair, it is a fabrication, and it
 * will happily invent an identifier out of a string whose other 13 characters were also
 * misread. Measured against Tesseract, allowing 3 erasures is precisely what produced the
 * wrong resolutions in docs/ocr-measurement.md; capping at 2 removes them.
 */
export const MAX_ERASURES = CHECK - 1

// ---------------------------------------------------------------------------
// GF(17)
// ---------------------------------------------------------------------------

const mod = (n) => ((n % P) + P) % P
const inv = (a) => {
  for (let i = 1; i < P; i++) if (mod(a * i) === 1) return i
  throw new Error(`no inverse for ${a} mod ${P}`)
}
const pow = (a, e) => {
  let r = 1
  for (let i = 0; i < e; i++) r = mod(r * a)
  return r
}

/**
 * Parity is three syndromes over the whole word, check symbols included:
 *   S_j = Σ (i+1)^j · vᵢ ≡ 0 (mod 17),  j = 0,1,2
 */
function syndromes (v) {
  const s = new Array(CHECK).fill(0)
  for (let i = 0; i < v.length; i++) {
    for (let j = 0; j < CHECK; j++) s[j] = mod(s[j] + pow(i + 1, j) * v[i])
  }
  return s
}

/** Gaussian elimination over GF(17). Returns null if the system is singular. */
function solveLinear (M, rhs) {
  const n = rhs.length
  const A = M.map((row, i) => [...row.map(mod), mod(rhs[i])])
  for (let col = 0; col < n; col++) {
    let piv = -1
    for (let r = col; r < n; r++) if (A[r][col] !== 0) { piv = r; break }
    if (piv < 0) return null
    ;[A[col], A[piv]] = [A[piv], A[col]]
    const ic = inv(A[col][col])
    for (let c = col; c <= n; c++) A[col][c] = mod(A[col][c] * ic)
    for (let r = 0; r < n; r++) {
      if (r === col || A[r][col] === 0) continue
      const f = A[r][col]
      for (let c = col; c <= n; c++) A[r][c] = mod(A[r][c] - f * A[col][c])
    }
  }
  return A.map((row) => row[n])
}

/**
 * Recover the symbols at up to CHECK known-blank positions.
 * The system is Vandermonde in the node values (p+1); positions are distinct and the word
 * is shorter than P, so the nodes stay distinct mod 17 and the system is always solvable.
 */
function solveErasures (word, positions) {
  const known = word.map((x, i) => (positions.includes(i) ? 0 : x))
  const s = syndromes(known)
  if (positions.length === 0) return s.every((x) => x === 0) ? [] : null
  const rows = Math.min(CHECK, CHECK)
  const M = []
  const rhs = []
  for (let j = 0; j < rows; j++) {
    M.push(positions.map((p) => pow(p + 1, j)))
    rhs.push(mod(-s[j]))
  }
  // Square the system off when there are fewer unknowns than equations, then verify the
  // remaining equations — an inconsistency means the damage is not what we assumed.
  const k = positions.length
  const sol = solveLinear(M.slice(0, k).map((r) => r.slice(0, k)), rhs.slice(0, k))
  if (!sol) return null
  for (let j = k; j < rows; j++) {
    let acc = 0
    for (let t = 0; t < k; t++) acc = mod(acc + pow(positions[t] + 1, j) * sol[t])
    if (acc !== rhs[j]) return null
  }
  return sol
}

// ---------------------------------------------------------------------------
// Encode
// ---------------------------------------------------------------------------

/** Append the check symbols to `data` (array of DATA GF(17) values). */
export function appendCheck (data) {
  if (data.length !== DATA) throw new Error(`expected ${DATA} data symbols, got ${data.length}`)
  const word = [...data, ...new Array(CHECK).fill(0)]
  const sol = solveErasures(word, CHECK_POSITIONS)
  CHECK_POSITIONS.forEach((p, k) => { word[p] = sol[k] })
  return word
}

/** Canonical hyphenated form, without the sentinel. */
export function format (word) {
  return word.map((v) => ALPHABET[v]).join('').match(new RegExp(`.{1,${GROUP}}`, 'g')).join('-')
}

/** Canonical printed string, sentinel included. */
export const withSentinel = (id) => SENTINEL + id

// ---------------------------------------------------------------------------
// Derive
// ---------------------------------------------------------------------------

/**
 * Derive an ID deterministically from the manifest URL.
 * Same URL always yields the same ID: no allocation server, no registry, no coordination.
 */
export async function fromUrl (url) {
  const canonical = String(url).trim().replace(/\/+$/, '').toLowerCase()
  const buf = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical)))
  // 128 bits reduced into 17^13 (~53 bits) leaves modulo bias far below any practical concern.
  let n = 0n
  for (let i = 0; i < 16; i++) n = (n << 8n) | BigInt(buf[i])
  const digits = []
  for (let i = 0; i < DATA; i++) {
    digits.unshift(Number(n % BigInt(P)))
    n /= BigInt(P)
  }
  return format(appendCheck(digits))
}

// ---------------------------------------------------------------------------
// Parse
// ---------------------------------------------------------------------------

const SYM = '[0-9A-Z]'
// Ordered by how much structure they carry: hyphenated groups are unambiguous, a bare run
// is only trusted when it stands alone as a token.
const CANDIDATE_RES = [
  new RegExp(`${SYM}{${GROUP}}(?:-${SYM}{${GROUP}}){${LENGTH / GROUP - 1}}`, 'g'),
  new RegExp(`${SYM}{${GROUP}}(?:[\\s\\u2010-\\u2015_.·]${SYM}{${GROUP}}){${LENGTH / GROUP - 1}}`, 'g'),
  new RegExp(`(?<![0-9A-Z])${SYM}{${LENGTH}}(?![0-9A-Z])`, 'g'),
]

/** Fold + classify one candidate token into a word plus its erasure positions. */
function toWord (token, foldTable = FOLD) {
  const folds = []
  const erasures = []
  const word = [...token].map((ch, i) => {
    if (ALPHABET.includes(ch)) return ALPHABET.indexOf(ch)
    const f = foldTable[ch]
    if (f) {
      folds.push({ at: i, from: ch, to: f })
      return ALPHABET.indexOf(f)
    }
    erasures.push(i)
    return 0
  })
  return { word, folds, erasures }
}

function decode (token, foldTable) {
  const { word, folds, erasures } = toWord(token, foldTable)
  const base = { folds, erasures }

  if (erasures.length > MAX_ERASURES) {
    return { ok: false, status: 'unrepairable', ...base, reason: `${erasures.length} unreadable characters; at most ${MAX_ERASURES} can be solved while leaving parity to verify the result` }
  }

  if (erasures.length > 0) {
    const fixed = solveErasures(word, erasures)
    if (!fixed) return { ok: false, status: 'unrepairable', ...base, reason: 'parity contradicts the readable characters' }
    erasures.forEach((p, k) => { word[p] = fixed[k] })
    return { ok: true, status: 'repaired', id: format(word), ...base, repair: { kind: 'erasure', positions: erasures } }
  }

  const [s0, s1, s2] = syndromes(word)
  if (s0 === 0 && s1 === 0 && s2 === 0) return { ok: true, status: 'valid', id: format(word), ...base }

  // A single error of magnitude e at position p produces S0=e, S1=(p+1)e, S2=(p+1)²e.
  // The identity S1² = S0·S2 is what the third check symbol buys: it distinguishes a real
  // single error from worse damage that merely happens to point at a valid position.
  if (s0 !== 0 && mod(s1 * s1) === mod(s0 * s2)) {
    const p = mod(s1 * inv(s0)) - 1
    if (p >= 0 && p < word.length) {
      const repaired = [...word]
      repaired[p] = mod(repaired[p] - s0)
      return {
        ok: true,
        status: 'repaired',
        id: format(repaired),
        ...base,
        repair: { kind: 'substitution', positions: [p], was: ALPHABET[word[p]], now: ALPHABET[repaired[p]] },
      }
    }
  }

  return { ok: false, status: 'unrepairable', ...base, reason: 'parity failed and the damage could not be located' }
}

/**
 * Parse an ID as read by OCR or a vision model.
 *
 * status:
 *   valid         — parity clean, use it
 *   repaired      — parity located and fixed the damage; `id` is the repaired value
 *   unrepairable  — damage exceeds what the check symbols can resolve
 *   malformed     — no AIQR identifier shape present
 *
 * Callers MUST NOT silently resolve a `repaired` result — see spec §7.3.
 */
export function parse (raw, { fold = FOLD } = {}) {
  if (typeof raw !== 'string') return { ok: false, status: 'malformed', reason: 'not a string' }

  const upper = raw.toUpperCase()
  const sentinelAt = upper.search(/AIQR\s*[:：]/)
  const hadSentinel = sentinelAt >= 0
  const scope = hadSentinel ? upper.slice(sentinelAt) : upper

  const seen = new Set()
  const attempts = []
  for (const re of CANDIDATE_RES) {
    for (const m of scope.matchAll(re)) {
      const token = m[0].replace(/[^0-9A-Z]/g, '')
      if (token.length !== LENGTH || seen.has(token)) continue
      seen.add(token)
      attempts.push({ token, at: m.index })
    }
  }

  if (attempts.length === 0) {
    return { ok: false, status: 'malformed', hadSentinel, reason: `no ${LENGTH}-symbol identifier found` }
  }

  const decoded = attempts.map((a) => ({ ...a, ...decode(a.token, fold) }))
  // Prefer a clean read over a repaired one, and an earlier position over a later one —
  // the identifier sits immediately after the sentinel, prose does not.
  const best =
    decoded.find((d) => d.status === 'valid') ??
    decoded.find((d) => d.status === 'repaired') ??
    decoded[0]
  return { ...best, hadSentinel }
}
