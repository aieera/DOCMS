// The redaction steps that need a page from pdf.js (PF-23: functions in a .ts file): whether a page
// may be redacted, which find matches become regions, and the size each region's page is measured
// in. The draft may hold regions on pages that are not shown, so these ask pdf.js for each page
// (pdf.js keeps its pages, so asking again is cheap). A page that cannot be read is never guessed.
import type { PDFDocumentProxy } from 'pdfjs-dist'

import type { OCRPage } from '@/api/ocr'
import { parseWordBoxes } from '@/lib/wordBoxes'

import type { FindMatch } from './findText'
import { matchToNorm, pageRefusal, pageSize, type PageSize } from './redactionGeometry'
import type { DraftRegion } from './useRedactionDraft'

type Pdf = Pick<PDFDocumentProxy, 'getPage'>

/** Thrown when a region's page cannot be read or may not be redacted: the Apply sends nothing. */
export class UnmeasuredPageError extends Error {
  constructor(readonly page: number) {
    super(`redaction: page ${page} could not be checked`)
    this.name = 'UnmeasuredPageError'
  }
}

/**
 * The OCR page's size (the burn's frame) and pdf.js's page differ by more than `SIZE_TOLERANCE_PT`:
 * a box drawn on the one would land elsewhere on the other, so the Apply sends nothing (B-M9).
 */
export class PageSizeMismatchError extends UnmeasuredPageError {
  constructor(page: number) {
    super(page)
    this.message = `redaction: page ${page} does not match its text positions`
    this.name = 'PageSizeMismatchError'
  }
}

/** How far, in points, the OCR page size may be from pdf.js's (rounding in either library). */
export const SIZE_TOLERANCE_PT = 1

/**
 * Whether `page` (1-based) may carry a region (`pageRefusal`: unit, rotation, view box; BB-403's
 * `allowRotated` lifts the last two). A page pdf.js cannot give (a destroyed document after a
 * signed-URL refresh, say) is no.
 */
export async function pageAllowed(pdf: Pdf, page: number, allowRotated: boolean): Promise<boolean> {
  try {
    const p = await pdf.getPage(page)
    return pageRefusal({ rotate: p.rotate, view: p.view, userUnit: p.userUnit }, allowRotated) === null
  } catch {
    return false
  }
}

/**
 * The regions Find & redact marks for `matches` (offsets into each OCR page's `text_content`), and
 * how many it could not mark: those on a page that may not be redacted, on a page without word
 * boxes, or whose words the OCR worker could not place (`matchToNorm` with the text).
 */
export async function planMarks(
  pdf: Pdf,
  ocrPages: readonly OCRPage[],
  matches: readonly FindMatch[],
  allowRotated: boolean,
): Promise<{ regions: Omit<DraftRegion, 'id'>[]; skipped: number }> {
  const byPage = new Map<number, FindMatch[]>()
  for (const m of matches) byPage.set(m.page, [...(byPage.get(m.page) ?? []), m])
  const regions: Omit<DraftRegion, 'id'>[] = []
  let skipped = 0
  for (const [page, onPage] of [...byPage].sort(([a], [b]) => a - b)) {
    const ocr = ocrPages.find((p) => p.page_number === page)
    const wb = ocr ? parseWordBoxes(ocr.word_boxes) : null
    if (!ocr || !wb || !(await pageAllowed(pdf, page, allowRotated))) {
      skipped += onPage.length
      continue
    }
    for (const m of onPage) {
      const box = matchToNorm(wb, m.start, m.end, ocr.text_content)
      if (box) regions.push({ page, box, source: 'find' })
      else skipped += 1
    }
  }
  return { regions, skipped }
}

/**
 * The size of each page that carries a region: the OCR page's (the burn's frame) when it has word
 * boxes, else pdf.js's viewport at scale 1. Rejects with `UnmeasuredPageError` for a page that
 * cannot be read or may not be redacted, and with `PageSizeMismatchError` for one whose OCR size is
 * more than a point off pdf.js's (B-M9), so no region is sent in a frame nobody checked.
 */
export async function measurePages(
  pdf: Pdf,
  ocrPages: readonly OCRPage[],
  pages: readonly number[],
  allowRotated: boolean,
): Promise<Map<number, PageSize>> {
  const sizes = new Map<number, PageSize>()
  for (const page of new Set(pages)) {
    let size: PageSize | null = null
    let mismatch = false
    try {
      const p = await pdf.getPage(page)
      if (pageRefusal({ rotate: p.rotate, view: p.view, userUnit: p.userUnit }, allowRotated) === null) {
        const wb = parseWordBoxes(ocrPages.find((o) => o.page_number === page)?.word_boxes)
        const viewport = p.getViewport({ scale: 1 })
        if (wb && !sameSize(wb, viewport)) mismatch = true
        else size = pageSize(wb, viewport)
      }
    } catch {
      size = null
    }
    if (mismatch) throw new PageSizeMismatchError(page)
    if (!size) throw new UnmeasuredPageError(page)
    sizes.set(page, size)
  }
  return sizes
}

function sameSize(wb: { page_width: number; page_height: number }, viewport: { width: number; height: number }): boolean {
  return (
    Math.abs(wb.page_width - viewport.width) <= SIZE_TOLERANCE_PT && Math.abs(wb.page_height - viewport.height) <= SIZE_TOLERANCE_PT
  )
}
