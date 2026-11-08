// The redaction maths (spec 7.5), pure. A region lives in the draft as a NormBox, a fraction of the
// page, so neither zoom nor the device pixel ratio enters it; it becomes points only on the way to
// the server.
//
// The frames, checked against PyMuPDF 1.24.10 (the library that burns, `apply_document_redaction`
// in services/intelligence/app/tasks/redact.py, and that writes the OCR word boxes in
// app/tasks/ocr.py `_extract_text_pdf`):
// - The burn reads each region as `fitz.Rect(x, y, x + width, y + height)` on `doc[page]`: PDF
//   points from the top-left of the CropBox, page 0-based.
// - On a page whose rotation is 0, PyMuPDF's word boxes, `page.rect` (stored as the OCR
//   `page_width` / `page_height`) and `add_redact_annot` share that frame, and so does pdf.js's
//   viewport at scale 1 (x - view[0], view[3] - y). A fraction of the page as drawn is therefore a
//   fraction of the page the burn sees.
// - On a rotated page PyMuPDF keeps the word boxes and the burn in the unrotated frame while
//   `page.rect` (and pdf.js's viewport) turn, so a box drawn on the turned page would land
//   elsewhere. Those pages are refused until BB-403 (`canRedactPage`, `viewer.redactRotatedPages`).
// - The word boxes' `start` / `end` are offsets into the page text in code points (Python
//   strings); the browser's are UTF-16 units. `matchToNorm` converts when it is given the text.
import type { Rectangle, RedactRegion } from '@/api/redaction'
import type { WordBoxPayload } from '@/lib/wordBoxes'

/** A box as fractions (0–1) of the page, from its top-left: the page as drawn on a page that is not rotated. */
export type NormBox = { x: number; y: number; w: number; h: number }

/** A page's size in PDF points: the OCR `page_width` / `page_height`, else pdf.js's viewport at scale 1. */
export type PageSize = { width: number; height: number }

/** A point in CSS pixels from the top-left of the page box on screen. */
export type LocalPoint = { x: number; y: number }

const finite = (...ns: number[]) => ns.every((n) => Number.isFinite(n))

/**
 * The region the server burns for `box` on the 1-based viewer page `page`: a 0-based page and the
 * box in points (`box × size`). Throws a RangeError for anything it cannot place, so a bad region
 * fails the Apply instead of being sent somewhere else or dropped.
 */
export function toPdfRegion(page: number, box: NormBox, size: PageSize): RedactRegion {
  if (!Number.isInteger(page) || page < 1) throw new RangeError(`redaction: page ${page} is not a viewer page`)
  if (!finite(box.x, box.y, box.w, box.h, size.width, size.height) || size.width <= 0 || size.height <= 0) {
    throw new RangeError('redaction: the box or the page size is not a number')
  }
  return {
    page: page - 1,
    x: box.x * size.width,
    y: box.y * size.height,
    width: box.w * size.width,
    height: box.h * size.height,
  }
}

/**
 * Narrower or shorter than 0.5% of the page (about 3–4 pt on Letter): a click or a slip of the
 * pointer, not a box. A tight box over one line of text (an SSN is about 11% × 1.5%) is kept.
 */
export function isTinyBox(box: NormBox): boolean {
  return box.w < 0.005 || box.h < 0.005
}

/** What pdf.js tells about a page that decides whether a box can be burned where it is drawn. */
export type PageFrame = { rotate: number; view: number[]; userUnit?: number }

/**
 * Why a page may not carry a region, or null when it may:
 * - `scaled`: a `/UserUnit` other than 1. pdf.js scales its viewport by it and PyMuPDF's handling
 *   is unverified, so the page fails safe (BB-403 does not lift this).
 * - `rotated`: a rotation or a view box that does not start at (0, 0), until BB-403
 *   (`allowRotated`, the `viewer.redactRotatedPages` capability) lifts it.
 */
export function pageRefusal(g: PageFrame, allowRotated: boolean): 'scaled' | 'rotated' | null {
  if ((g.userUnit ?? 1) !== 1) return 'scaled'
  if (allowRotated) return null
  return g.rotate % 360 === 0 && g.view[0] === 0 && g.view[1] === 0 ? null : 'rotated'
}

/**
 * Whether pdf.js and the burn share a frame on this page: rotation 0, a view box from (0, 0) and
 * a unit of 1. `null` (the page is not measured yet) is no.
 */
export function canRedactPage(g: PageFrame | null): boolean {
  return g !== null && pageRefusal(g, false) === null
}

// The code-point index of the UTF-16 index `i` in `text`.
function codePointIndex(text: string, i: number): number {
  let cp = 0
  for (let at = 0; at < i && at < text.length; at++) {
    const c = text.charCodeAt(at)
    // A high surrogate followed by a low one is one code point.
    if (c >= 0xd800 && c <= 0xdbff && at + 1 < text.length) {
      const d = text.charCodeAt(at + 1)
      if (d >= 0xdc00 && d <= 0xdfff) at++
    }
    cp++
  }
  return cp
}

/**
 * The box of a match `[start, end)` on one OCR page: the union of the word boxes it overlaps, as a
 * fraction of `page_width` / `page_height`; `null` when no word box is under it.
 *
 * With `text` (the page's `text_content`, which the match indexes, PF-11), the offsets are read as
 * UTF-16 and converted to the worker's code points, and every character of the match that is not
 * white space must lie inside a word box: a word the worker could not place has no box, and a
 * union without it would leave that word readable. Such a match is `null`.
 */
export function matchToNorm(wb: WordBoxPayload, start: number, end: number, text?: string): NormBox | null {
  let s = start
  let e = end
  if (text !== undefined) {
    s = codePointIndex(text, start)
    e = s
    // Walk the match only (by code point): a page of text is not copied per match.
    for (const ch of text.slice(start, end)) {
      const i = e++
      if (/\s/u.test(ch)) continue
      if (!wb.words.some((w) => w.start <= i && i < w.end)) return null
    }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const w of wb.words) {
    if (w.end <= s || w.start >= e) continue
    minX = Math.min(minX, w.x0)
    minY = Math.min(minY, w.y0)
    maxX = Math.max(maxX, w.x1)
    maxY = Math.max(maxY, w.y1)
  }
  if (minX === Infinity) return null
  const W = wb.page_width
  const H = wb.page_height
  return { x: minX / W, y: minY / H, w: (maxX - minX) / W, h: (maxY - minY) / H }
}

/** A candidate's rectangle (word-box frame, points) as a fraction of the page. */
export function rectToNorm(r: Rectangle, size: PageSize): NormBox {
  return { x: r.x0 / size.width, y: r.y0 / size.height, w: (r.x1 - r.x0) / size.width, h: (r.y1 - r.y0) / size.height }
}

/** The page size the regions are measured in: the OCR page's, else pdf.js's at scale 1, else unknown. */
export function pageSize(
  wb: Pick<WordBoxPayload, 'page_width' | 'page_height'> | null | undefined,
  viewport: { width: number; height: number } | null,
): PageSize | null {
  if (wb) return { width: wb.page_width, height: wb.page_height }
  if (viewport) return { width: viewport.width, height: viewport.height }
  return null
}

/** A pointer position relative to the page box on screen (both in CSS pixels). */
export function localPoint(clientX: number, clientY: number, rect: { left: number; top: number }): LocalPoint {
  return { x: clientX - rect.left, y: clientY - rect.top }
}

const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max)

/** The box between two points of a drag, whichever way it went, held inside the page. */
export function dragBox(a: LocalPoint, b: LocalPoint, size: { width: number; height: number }): NormBox {
  const left = clamp(Math.min(a.x, b.x), size.width)
  const right = clamp(Math.max(a.x, b.x), size.width)
  const top = clamp(Math.min(a.y, b.y), size.height)
  const bottom = clamp(Math.max(a.y, b.y), size.height)
  return { x: left / size.width, y: top / size.height, w: (right - left) / size.width, h: (bottom - top) / size.height }
}

/** The same box: what a second Mark of the same match produces. */
export function sameBox(a: NormBox, b: NormBox): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}
