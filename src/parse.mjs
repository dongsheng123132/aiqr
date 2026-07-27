// Parses an AIQR caption out of free text.
//
// The input is expected to be sloppy: whatever a vision model or OCR pass produced when it
// looked at a photo of a label. Identifier handling lives in aiqr-id.mjs; this module is
// only responsible for pulling the three caption lines apart.

import * as ID from './aiqr-id.mjs'

const URL_RE = /https?:\/\/[^\s<>"'）)】\]]+/g

/**
 * @param {string} text raw OCR / vision output
 * @returns {{ok, id, idStatus, repair, urls, summary, hadSentinel}}
 */
export function parseCaption (text) {
  const src = String(text ?? '')
  const id = ID.parse(src)
  const urls = [...new Set(src.match(URL_RE) ?? [])]

  // Spec §4 fixes the caption as three adjacent lines in order: summary, URL, identifier.
  // So anchor on the machine-recognisable lines and walk UP, rather than taking the first
  // line that merely looks like prose — a vision model usually prefixes its own commentary
  // ("Here is what I see in the image:") which would otherwise win.
  const lines = src.split(/\r?\n/).map((l) => l.trim())
  const isUrlLine = (l) => /^https?:\/\//i.test(l)
  const isIdLine = (l) => /AIQR\s*[:：]/i.test(l) || (ID.parse(l).ok && l.length < 40)

  let anchor = lines.findIndex(isUrlLine)
  if (anchor < 0) anchor = lines.findIndex(isIdLine)

  let summary = null
  if (anchor > 0) {
    for (let i = anchor - 1; i >= 0; i--) {
      if (lines[i].length >= 2 && !isUrlLine(lines[i]) && !isIdLine(lines[i])) { summary = lines[i]; break }
    }
  }
  // No anchor at all (caption partially unreadable): fall back to the first substantive line.
  if (summary === null && anchor < 0) {
    summary = lines.find((l) => l.length >= 2) ?? null
  }

  return {
    ok: id.ok || urls.length > 0,
    id: id.ok ? id.id : null,
    idStatus: id.status,
    repair: id.repair ?? null,
    folds: id.folds ?? [],
    erasures: id.erasures ?? [],
    hadSentinel: Boolean(id.hadSentinel),
    urls,
    summary,
  }
}
