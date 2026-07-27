// AIQR over RFC 9264 linksets.
//
// v0.1 of this project defined its own manifest format and its own discovery ladder. Both
// turned out to be reinventions of GS1 Digital Link and its conformant resolver, which are
// deployed, tested and backed by the organisation behind essentially every barcode in
// existence. So AIQR no longer carries a manifest format. It carries:
//
//   1. link relation types for the things GS1's vocabulary has no word for — an MCP server,
//      a callable action, an agent-facing safety constraint;
//   2. the visible caption block, which is the part nothing else does.
//
// RFC 9264 §4.2.1 allows any URI as an extension relation type, and GS1's own linkset schema
// accepts them, so these ride inside an ordinary GS1-conformant response. A vendor already
// running a resolver adds AIQR by adding link entries — not by hosting a second document.

/**
 * Vocabulary namespace. MUST be a domain the publisher of this spec controls, and SHOULD
 * serve documentation for each term. Placeholder until a domain is registered.
 */
export const VOC = 'https://aiqr.cc/voc/'
export const MEDIA_TYPE = 'application/linkset+json'
export const SPEC_VERSION = '0.2'

export const REL = {
  mcp: `${VOC}mcp`,
  action: `${VOC}action`,
  safety: `${VOC}safety`,
  knowledge: `${VOC}knowledge`,
}
/** Extension attribute carrying a stable action identifier. RFC 9264 extension attributes are arrays. */
export const ATTR_ACTION_ID = `${VOC}actionId`

/** GS1 relations AIQR reuses rather than duplicating. */
export const GS1 = {
  defaultLink: 'https://gs1.org/voc/defaultLink',
  pip: 'https://gs1.org/voc/pip',
  instructions: 'https://gs1.org/voc/instructions',
  safetyInfo: 'https://gs1.org/voc/safetyInformation',
  recallStatus: 'https://gs1.org/voc/recallStatus',
}

const isStr = (v) => typeof v === 'string' && v.trim().length > 0
const isHttps = (v) => isStr(v) && /^https:\/\//i.test(v)
const isRelationName = (k) => /^[a-z-]+$/.test(k) || /^https?:\/\//i.test(k)

const RESERVED = new Set(['anchor', 'description', 'itemDescription', 'profile'])

/**
 * Validate a linkset against RFC 9264, then against the extra things AIQR needs on top.
 * @returns {{ok, errors, warnings, contexts}}
 */
export function validate (doc) {
  const errors = []
  const warnings = []

  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return { ok: false, errors: ['linkset must be a JSON object'], warnings, contexts: [] }
  }
  if (!Array.isArray(doc.linkset)) {
    return { ok: false, errors: ['`linkset` must be an array (RFC 9264 §4.2)'], warnings, contexts: [] }
  }

  const contexts = []
  doc.linkset.forEach((ctx, i) => {
    if (typeof ctx !== 'object' || ctx === null) return errors.push(`linkset[${i}] must be an object`)

    // A context object with no anchor is the document-level metadata block GS1 uses for
    // creator/modified. Legal, but it carries no links, so skip the link checks.
    const hasLinks = Object.keys(ctx).some((k) => !RESERVED.has(k) && isRelationName(k) && Array.isArray(ctx[k]))
    if (!isStr(ctx.anchor)) {
      if (hasLinks) errors.push(`linkset[${i}]: \`anchor\` is required on any context that carries links`)
      return
    }
    if (!isHttps(ctx.anchor)) errors.push(`linkset[${i}].anchor must be https`)

    const rels = {}
    for (const [key, val] of Object.entries(ctx)) {
      if (RESERVED.has(key)) continue
      if (!isRelationName(key)) {
        errors.push(`linkset[${i}]: "${key}" is not a valid relation type — use a registered name or an absolute URI (RFC 9264 §4.2.1)`)
        continue
      }
      if (!Array.isArray(val)) {
        errors.push(`linkset[${i}]."${key}" must be an array of link targets`)
        continue
      }
      val.forEach((link, j) => {
        if (typeof link !== 'object' || link === null) return errors.push(`linkset[${i}]."${key}"[${j}] must be an object`)
        if (!isStr(link.href)) errors.push(`linkset[${i}]."${key}"[${j}].href is required`)
        else if (!isHttps(link.href)) errors.push(`linkset[${i}]."${key}"[${j}].href must be https`)
        // AIQR additions are held to a higher bar than RFC 9264 requires, because an agent
        // has to render them to a user before acting on them.
        if (key === REL.action) {
          const id = link[ATTR_ACTION_ID]
          if (!Array.isArray(id) || !isStr(id[0])) {
            errors.push(`linkset[${i}].action[${j}]: \`${ATTR_ACTION_ID}\` is required and must be an array of one stable identifier`)
          }
          if (!isStr(link.title)) errors.push(`linkset[${i}].action[${j}].title is required — an agent must be able to name the action to the user`)
        }
      })
      rels[key] = val
    }

    const description = ctx.description ?? ctx.itemDescription ?? null
    if (!isStr(description)) {
      errors.push(`linkset[${i}]: \`description\` is required by AIQR — it is the text the caption block prints and the only thing an agent gets with no further fetch`)
    } else if (description.length > 300) {
      warnings.push(`linkset[${i}]: \`description\` exceeds 300 chars; it has to fit on a printed label`)
    }
    if (ctx.itemDescription && !ctx.description) {
      warnings.push(`linkset[${i}]: \`itemDescription\` is deprecated in GS1's schema — prefer \`description\``)
    }

    const actionIds = (rels[REL.action] ?? []).map((a) => a?.[ATTR_ACTION_ID]?.[0]).filter(isStr)
    if (new Set(actionIds).size !== actionIds.length) {
      errors.push(`linkset[${i}]: action identifiers must be unique within a context`)
    }

    const hasAgentSurface = Boolean(rels[REL.mcp] || rels[REL.action])
    if (hasAgentSurface && !rels[REL.safety]) {
      warnings.push(`linkset[${i}]: exposes ${rels[REL.mcp] ? 'an MCP server' : 'actions'} but declares no ${REL.safety} — state what an agent must not do unsupervised`)
    }
    if (!hasAgentSurface && !rels[GS1.instructions] && !rels[REL.knowledge]) {
      warnings.push(`linkset[${i}]: no knowledge, instructions or agent surface — an agent can describe this thing but cannot do anything with it`)
    }

    contexts.push({ anchor: ctx.anchor, description, relations: rels, actionIds })
  })

  if (contexts.length === 0 && errors.length === 0) {
    errors.push('linkset contains no context with an anchor')
  }

  return { ok: errors.length === 0, errors, warnings, contexts }
}

/**
 * Resolve a linkset from the URL printed on the label, using the mechanics a
 * GS1-conformant resolver already implements. Nothing here is AIQR-specific.
 * @returns {Promise<{ok, via?, url?, linkset?, error?}>}
 */
export async function discover (url, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const get = async (target, headers) => {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), timeoutMs)
    try {
      return await fetchImpl(target, { headers, redirect: 'follow', signal: ac.signal })
    } finally {
      clearTimeout(t)
    }
  }
  const asLinkset = async (res) => {
    const ct = res.headers.get('content-type') || ''
    if (!res.ok || !/linkset\+json|application\/json/i.test(ct)) return null
    return res.json()
  }

  // 1. Content negotiation — the resolver standard requires application/linkset+json support.
  try {
    const res = await get(url, { Accept: `${MEDIA_TYPE};q=1.0, application/json;q=0.8` })
    const ls = await asLinkset(res)
    if (ls) return { ok: true, via: 'content-negotiation', url: res.url || url, linkset: ls }
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, error: `timeout after ${timeoutMs}ms` }
  }

  // 2. linkType=all — GS1's convention for "give me every link, not the default redirect".
  try {
    const u = new URL(url)
    u.searchParams.set('linkType', 'all')
    const res = await get(u.toString(), { Accept: MEDIA_TYPE })
    const ls = await asLinkset(res)
    if (ls) return { ok: true, via: 'linkType=all', url: u.toString(), linkset: ls }
  } catch { /* fall through */ }

  // 3. HTTP Link header — Principle 9 requires links be exposed there even on a redirect.
  try {
    const res = await get(url, { Accept: 'text/html' })
    const header = res.headers.get('link')
    if (header) {
      const linkset = [{ anchor: res.url || url, ...parseLinkHeader(header) }]
      if (Object.keys(linkset[0]).length > 1) return { ok: true, via: 'link-header', url: res.url || url, linkset: { linkset } }
    }
  } catch { /* fall through */ }

  return { ok: false, error: 'no linkset found via content negotiation, linkType=all, or the HTTP Link header' }
}

/** Minimal RFC 8288 Link header parser, shaped into linkset relation buckets. */
export function parseLinkHeader (header) {
  const out = {}
  for (const part of String(header).split(/,\s*(?=<)/)) {
    const m = part.match(/^\s*<([^>]+)>\s*(.*)$/)
    if (!m) continue
    const link = { href: m[1] }
    let rel = null
    for (const p of m[2].split(';')) {
      const kv = p.match(/\s*([a-zA-Z*]+)\s*=\s*"?([^";]*)"?/)
      if (!kv) continue
      if (kv[1] === 'rel') rel = kv[2]
      else link[kv[1]] = kv[2]
    }
    if (!rel) continue
    ;(out[rel] ??= []).push(link)
  }
  return out
}
