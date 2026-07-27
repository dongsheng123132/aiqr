#!/usr/bin/env node
// AIQR reference CLI.
//
// Machine contract (see ~/CLAUDE.md §14): results go to stdout, logs to stderr, --json
// everywhere, no ANSI when stdout is not a TTY. Exit codes: 0 ok, 1 failed, 2 usage, 3 network.

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import * as AiqrId from '../src/aiqr-id.mjs'
import { render } from '../src/render.mjs'
import { validate, discover, SPEC_VERSION, REL } from '../src/linkset.mjs'
import { parseCaption } from '../src/parse.mjs'

const EXIT = { OK: 0, FAILED: 1, USAGE: 2, NETWORK: 3 }
const TTY = process.stdout.isTTY
const c = (code, s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : s)
const log = (...a) => console.error(...a)
const die = (msg, code = EXIT.USAGE) => { log(c(31, 'error:'), msg); process.exit(code) }

function parseArgs (argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      if (eq > -1) flags[a.slice(2, eq)] = a.slice(eq + 1)
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[a.slice(2)] = argv[++i]
      else flags[a.slice(2)] = true
    } else positional.push(a)
  }
  return { flags, positional }
}

const emit = (json, obj, human) => {
  if (json) console.log(JSON.stringify(obj, null, 2))
  else human()
  return obj.ok === false ? EXIT.FAILED : EXIT.OK
}

const USAGE = `aiqr — AIQR (爱码) reference tools · spec v${SPEC_VERSION}

  aiqr gen --url <url> --summary <text> [--out f.png] [--style plain|matrix]
                                        [--px 1024] [--ec L|M|Q|H] [--id <id>]
      Render a QR plus its AI-readable caption block.

  aiqr id <url>                          Derive the deterministic AIQR ID for a URL.
  aiqr id --verify XXXX-XXXX-XXXX-XXXX   Check + repair an identifier as OCR read it.
  aiqr parse [--text <s> | < file]       Extract ID / URL / summary from OCR output.
  aiqr validate <linkset.json>           Validate an RFC 9264 linkset + AIQR relations.
  aiqr resolve <url>                     Discover + validate a live linkset (network).

  --json    machine-readable output on stdout
`

async function cmdGen (flags) {
  const url = flags.url
  const summary = flags.summary
  if (!url || typeof url !== 'string') die('gen requires --url')
  if (!summary || typeof summary !== 'string') die('gen requires --summary (the line that works with no network)')
  if (!/^https?:\/\//i.test(url)) die('--url must be an absolute http(s) URL')

  const style = flags.style ?? 'plain'
  if (!['plain', 'matrix'].includes(style)) die('--style must be plain or matrix')
  const ec = (flags.ec ?? 'M').toUpperCase()
  if (!['L', 'M', 'Q', 'H'].includes(ec)) die('--ec must be L, M, Q or H')
  const px = Number(flags.px ?? 1024)
  if (!Number.isFinite(px) || px < 256 || px > 4096) die('--px must be between 256 and 4096')

  const id = typeof flags.id === 'string' ? flags.id : await AiqrId.fromUrl(url)
  const check = AiqrId.parse(id)
  if (!check.ok) die(`--id is invalid: ${check.reason}`)
  if (check.status === 'repaired') die('--id has a parity error; pass the exact identifier')

  const out = typeof flags.out === 'string' ? flags.out : 'aiqr.png'
  const { png, svg, meta, warnings } = await render({ url, summary, id: check.id, style, px, ec })

  await fs.mkdir(path.dirname(path.resolve(out)), { recursive: true })
  await fs.writeFile(out, png)
  if (flags.svg) await fs.writeFile(String(flags.svg), svg)
  for (const w of warnings) log(c(33, 'warn:'), w)

  return emit(flags.json, { ok: true, out: path.resolve(out), id: check.id, url, summary, ...meta, warnings }, () => {
    console.log(`${c(32, '✓')} ${out}  ${meta.width}x${meta.height}  QR v${meta.qrVersion} (${meta.qrModules}²) ec=${ec} style=${style}`)
    console.log(`  AIQR:${check.id}`)
  })
}

async function cmdId (flags, positional) {
  if (typeof flags.verify === 'string') {
    const r = AiqrId.parse(flags.verify)
    return emit(flags.json, r, () => {
      if (r.status === 'valid') console.log(`${c(32, '✓')} ${r.id}`)
      else if (r.status === 'repaired') {
        console.log(`${c(33, '~')} ${r.id}   (repaired: ${r.repair.kind} at ${r.repair.positions.join(',')})`)
        log(c(33, 'warn:'), 'a repaired identifier MUST be confirmed against the resolved manifest — spec §7.3')
      } else console.log(`${c(31, '✗')} ${r.reason}`)
    })
  }
  const url = positional[0]
  if (!url) die('id requires a URL, or --verify <id>')
  const id = await AiqrId.fromUrl(url)
  return emit(flags.json, { ok: true, id, url, printed: AiqrId.withSentinel(id) }, () => console.log(id))
}

async function readStdin () {
  if (process.stdin.isTTY) return ''
  const chunks = []
  for await (const ch of process.stdin) chunks.push(ch)
  return Buffer.concat(chunks).toString('utf8')
}

async function cmdParse (flags) {
  const text = typeof flags.text === 'string' ? flags.text : await readStdin()
  if (!text.trim()) die('parse requires --text <s> or text on stdin')
  const r = parseCaption(text)
  return emit(flags.json, r, () => {
    console.log(`id      : ${r.id ?? '—'}  (${r.idStatus})`)
    console.log(`urls    : ${r.urls.join(', ') || '—'}`)
    console.log(`summary : ${r.summary ?? '—'}`)
    if (r.idStatus === 'repaired') {
      log(c(33, 'warn:'), `identifier was repaired (${r.repair.kind}) — it MUST be confirmed against the resolved manifest, spec §7.3`)
    } else if (r.idStatus === 'unrepairable') {
      log(c(33, 'warn:'), 'an AIQR identifier was present but too damaged to trust — do not resolve it')
    }
  })
}

const summarise = (ctx) => {
  const n = (rel) => (ctx.relations[rel] ?? []).length
  const bits = []
  if (n(REL.mcp)) bits.push(`${n(REL.mcp)} mcp`)
  if (ctx.actionIds.length) bits.push(`${ctx.actionIds.length} actions [${ctx.actionIds.join(', ')}]`)
  if (n(REL.knowledge)) bits.push(`${n(REL.knowledge)} knowledge`)
  if (n(REL.safety)) bits.push('safety')
  const gs1 = Object.keys(ctx.relations).filter((k) => k.startsWith('https://gs1.org/voc/')).length
  if (gs1) bits.push(`${gs1} gs1 links`)
  return bits.join(' · ') || 'no links'
}

async function cmdValidate (flags, positional) {
  const file = positional[0]
  if (!file) die('validate requires a linkset path')
  let doc
  try {
    doc = JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (e) {
    die(`cannot read ${file}: ${e.message}`, EXIT.FAILED)
  }
  const r = validate(doc)
  return emit(flags.json, { ...r, file }, () => {
    for (const e of r.errors) console.log(`${c(31, '✗')} ${e}`)
    for (const w of r.warnings) console.log(`${c(33, '!')} ${w}`)
    if (r.ok) {
      console.log(`${c(32, '✓')} valid linkset — ${r.contexts.length} context(s)`)
      for (const ctx of r.contexts) {
        console.log(`  ${ctx.anchor}`)
        console.log(`    ${ctx.description}`)
        console.log(`    ${summarise(ctx)}`)
      }
    }
  })
}

async function cmdResolve (flags, positional) {
  const url = positional[0]
  if (!url) die('resolve requires a URL')
  const d = await discover(url)
  if (!d.ok) {
    const obj = { ok: false, url, error: d.error }
    if (flags.json) console.log(JSON.stringify(obj, null, 2))
    else console.log(`${c(31, '✗')} ${d.error}`)
    return EXIT.NETWORK
  }
  const v = validate(d.linkset)
  return emit(flags.json, { ok: v.ok, via: d.via, url: d.url, linkset: d.linkset, ...v }, () => {
    console.log(`${c(32, '✓')} found via ${d.via}: ${d.url}`)
    for (const e of v.errors) console.log(`${c(31, '✗')} ${e}`)
    for (const w of v.warnings) console.log(`${c(33, '!')} ${w}`)
    for (const ctx of v.contexts) console.log(`  ${ctx.anchor}  —  ${summarise(ctx)}`)
    console.log(JSON.stringify(d.linkset, null, 2))
  })
}

const { flags, positional } = parseArgs(process.argv.slice(2))
const cmd = positional.shift()
if (!cmd || flags.help || cmd === 'help') { console.log(USAGE); process.exit(cmd ? EXIT.OK : EXIT.USAGE) }

const table = { gen: cmdGen, id: cmdId, parse: cmdParse, validate: cmdValidate, resolve: cmdResolve }
const fn = table[cmd]
if (!fn) die(`unknown command "${cmd}"\n\n${USAGE}`)

try {
  process.exit(await fn(flags, positional))
} catch (e) {
  die(e.stack ?? e.message, EXIT.FAILED)
}
