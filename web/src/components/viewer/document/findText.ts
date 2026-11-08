// Find in document, the pure half (spec 7.6): how text is folded so that "resume" finds "Résumé" and
// an Arabic word finds itself with its vowel marks, how matches are found with offsets into the
// ORIGINAL text, and how a match is drawn into pdf.js's text layer. The hooks that feed it text and
// the bar that drives it live beside this file.
import type { CustomTextRenderer } from 'react-pdf/dist/shared/types.js'

/** A match: the 1-based page and the half-open range `[start, end)` in that page's original text. */
export type FindMatch = { page: number; start: number; end: number }

/** The results stop here ("1000+"). */
export const FIND_CAP = 1000

/**
 * How much text one slice of folding takes: about 3 ms for Latin and 8 ms for Arabic on a laptop,
 * so a 2 MiB file never holds the thread for a frame or two, let alone a second.
 */
export const FOLD_CHARS = 16 * 1024

export interface Folded {
  /** The text with accents and vowel marks gone, lower case, every kind of space a plain space. */
  folded: string
  /** `map[i]` is where folded index `i` starts in the original text. */
  map: number[]
}

/** A folded page and the length of the original, which the end of a match at the page's end needs. */
export interface Indexed extends Folded {
  length: number
}

// What a search ignores besides marks: format characters (zero-width joiners, direction marks, soft
// hyphen) and the Arabic tatweel (U+0640, a stretch of the line, not a letter).
const IGNORED = /[\p{M}\p{Cf}\u0640]/u
const SPACE = /\s/u

/**
 * Folds `s[from, to)` onto the end of `out` and returns where it stopped in `s`: `to`, or one unit
 * past it when `to` fell inside a surrogate pair (a pair is never split). Folding is per code point,
 * so folding a text in slices gives exactly what folding it whole gives.
 */
export function foldInto(out: Folded, s: string, from: number, to: number): number {
  let at = from
  for (; at < to; ) {
    const code = s.charCodeAt(at)
    if (code < 0x80) {
      // ASCII has no marks to drop and nothing to decompose: only case and white space. This is
      // most of the text of most documents, and it skips `normalize` and the regular expressions.
      const folded = code === 32 || (code >= 9 && code <= 13) ? ' ' : code >= 65 && code <= 90 ? s[at].toLocaleLowerCase() : s[at]
      out.folded += folded
      for (let i = 0; i < folded.length; i++) out.map.push(at)
      at += 1
      continue
    }
    const ch = String.fromCodePoint(s.codePointAt(at)!)
    for (const part of ch.normalize('NFD')) {
      if (IGNORED.test(part)) continue
      const folded = SPACE.test(part) ? ' ' : part.toLocaleLowerCase()
      out.folded += folded
      for (let i = 0; i < folded.length; i++) out.map.push(at)
    }
    at += ch.length
  }
  return at
}

/**
 * Folds `s` for matching: NFD, then marks (`\p{M}`: Latin accents, Arabic harakat), format
 * characters (`\p{Cf}`: ZWNJ, ZWJ, LRM, RLM, soft hyphen) and tatweel dropped, then
 * `toLocaleLowerCase()`. Every kind of whitespace becomes one space (one for one, so offsets keep
 * their meaning), which lets a phrase match across the line break pdf.js puts in the page text.
 */
export function foldForSearch(s: string): Folded {
  const out: Folded = { folded: '', map: [] }
  foldInto(out, s, 0, s.length)
  return out
}

/** Folds a page once, so a new query only has to search it. */
export function indexText(s: string): Indexed {
  return { ...foldForSearch(s), length: s.length }
}

/**
 * A text folded a slice at a time. One page of a stored file can be 2 MiB, which takes about a second
 * to fold: `advanceFold` does a bounded amount, and the caller spreads the calls over idle time.
 */
export interface FoldJob {
  readonly texts: readonly string[]
  readonly out: Folded[]
  /** How much of each page is folded, as an offset in the original. */
  readonly consumed: number[]
  /** The first page that is not folded to its end. */
  page: number
}

export function startFold(texts: readonly string[]): FoldJob {
  const job: FoldJob = { texts, out: texts.map(() => ({ folded: '', map: [] })), consumed: texts.map(() => 0), page: 0 }
  skipFolded(job)
  return job
}

// Pages that need no more work (finished, or empty) are stepped over.
function skipFolded(job: FoldJob) {
  while (job.page < job.texts.length && job.consumed[job.page] >= job.texts[job.page].length) job.page++
}

/** Folds the next `budget` characters (a page ends a slice early; a surrogate pair is not split). */
export function advanceFold(job: FoldJob, budget: number): void {
  let left = budget
  while (left > 0 && job.page < job.texts.length) {
    const text = job.texts[job.page]
    const from = job.consumed[job.page]
    const stopped = foldInto(job.out[job.page], text, from, Math.min(text.length, from + left))
    job.consumed[job.page] = stopped
    left -= stopped - from
    skipFolded(job)
  }
}

export const foldDone = (job: FoldJob): boolean => job.page >= job.texts.length

/**
 * The pages as folded so far, searchable now. A page not folded to its end has the length of what
 * was folded, so a match at the edge ends there and not at the end of the full text. The `map` of a
 * page is the job's own array, which grows: only indexes below `folded.length` are meaningful.
 */
export function foldSnapshot(job: FoldJob): Indexed[] {
  return job.out.map((o, i) => ({ folded: o.folded, map: o.map, length: job.consumed[i] }))
}

// Where the match [fs, fe) of a folded page ends in the original: at the next letter that survived
// the fold, so the marks trailing the last letter stay inside the highlight.
function originalEnd(page: Indexed, fs: number, fe: number): number {
  const start = page.map[fs]
  const next = fe < page.map.length ? page.map[fe] : page.length
  // A character that folds into several letters (a Hangul syllable) can be matched in part.
  return Math.max(next, start + 1)
}

/**
 * The matches of `query` in folded pages, in reading order. A page's number is its place in `pages`
 * plus one. The search stops after `cap` matches (`capped`).
 */
export function searchIndexed(pages: readonly Indexed[], query: string, cap = FIND_CAP): { matches: FindMatch[]; capped: boolean } {
  const needle = foldForSearch(query.trim()).folded
  const matches: FindMatch[] = []
  if (needle === '') return { matches, capped: false }
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p]
    let from = 0
    for (;;) {
      const at = page.folded.indexOf(needle, from)
      if (at < 0) break
      if (matches.length === cap) return { matches, capped: true }
      matches.push({ page: p + 1, start: page.map[at], end: originalEnd(page, at, at + needle.length) })
      from = at + needle.length
    }
  }
  return { matches, capped: false }
}

/**
 * The matches of `query` in `pages` (the text of each page, page 1 first). A query that is empty
 * after `trim()` matches nothing.
 */
export function findInPages(pages: readonly string[], query: string, cap = FIND_CAP): { matches: FindMatch[]; capped: boolean } {
  return searchIndexed(pages.map(indexText), query, cap)
}

/**
 * The page texts to search, laid out by page number (OCR numbers can be sparse; a gap is an empty
 * page), so a match's `page` is the page the viewer shows. `raw` reads the engine's text, which is
 * what the word boxes index; otherwise a reviewer's correction replaces it, as on screen.
 */
export function ocrPageTexts(
  pages: ReadonlyArray<{ page_number: number; text_content: string; corrected_text?: string | null }>,
  raw: boolean,
): string[] {
  const out: string[] = []
  for (const p of pages) {
    if (!Number.isInteger(p.page_number) || p.page_number < 1) continue
    out[p.page_number - 1] = raw ? p.text_content : (p.corrected_text ?? p.text_content)
  }
  // `Array.from` turns the holes of a sparse page list into empty pages.
  return Array.from(out, (text) => text ?? '')
}

/**
 * One pdf.js page's text: the items' strings joined, a new line after each item that ends one.
 * `itemStarts[i]` is where item `i` begins in `text`; the text layer is drawn item by item.
 */
export function pdfPageText(items: ReadonlyArray<{ str: string; hasEOL?: boolean }>): { text: string; itemStarts: number[] } {
  let text = ''
  const itemStarts: number[] = []
  for (const item of items) {
    itemStarts.push(text.length)
    text += item.str
    if (item.hasEOL) text += '\n'
  }
  return { text, itemStarts }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c])

// `data-find` is the match's start in the page text: every piece of one match (a match can run over
// several text-layer items) carries the same value, so the viewer can find the current match's
// pieces and mark them `data-current` (the ring) without re-drawing the text layer.
const MARK_CLASS = 'rounded-[2px] bg-chart-5/35 text-inherit data-[current=true]:ring-2 data-[current=true]:ring-chart-5'
const markOpen = (matchStart: number) => `<mark class="${MARK_CLASS}" data-find="${matchStart}">`

/**
 * The HTML of one text-layer item with the parts that `ranges` cover (offsets in the page text,
 * ascending) wrapped in `<mark data-find="{range start}">`. The item starts at `itemStart` in the
 * page text. Everything that comes from the document is HTML-escaped: the text layer reads this
 * string as markup.
 */
export function markItemHtml(str: string, itemStart: number, ranges: ReadonlyArray<readonly [number, number]>): string {
  const itemEnd = itemStart + str.length
  let html = ''
  let at = 0
  for (const [rangeStart, rangeEnd] of ranges) {
    const s = Math.max(rangeStart - itemStart, at)
    const e = Math.min(rangeEnd, itemEnd) - itemStart
    if (e <= s) continue
    html += escapeHtml(str.slice(at, s)) + markOpen(rangeStart) + escapeHtml(str.slice(s, e)) + '</mark>'
    at = e
  }
  return html + escapeHtml(str.slice(at))
}

/** What the text-layer renderer needs of the pages that hold matches. */
export interface RenderData {
  /** Page number to the ranges to mark, ascending. */
  ranges: ReadonlyMap<number, ReadonlyArray<readonly [number, number]>>
  /** Page number to where each of its items starts in the page text. */
  starts: ReadonlyMap<number, readonly number[]>
}

/**
 * A react-pdf `customTextRenderer`. It asks `read` for its data every time it is called, so the
 * function can stay the same while matches are still being added; react-pdf draws the whole text
 * layer again whenever the function itself changes.
 */
export function makeTextRenderer(read: () => RenderData): CustomTextRenderer {
  return ({ pageNumber, itemIndex, str }) => {
    const { ranges, starts } = read()
    const itemStart = starts.get(pageNumber)?.[itemIndex]
    return markItemHtml(str, itemStart ?? 0, itemStart === undefined ? [] : (ranges.get(pageNumber) ?? []))
  }
}

/** The next (`1`) or previous (`-1`) of `n` items, wrapping around. */
export function stepIndex(i: number, n: number, dir: 1 | -1): number {
  return n <= 0 ? 0 : (i + dir + n) % n
}
