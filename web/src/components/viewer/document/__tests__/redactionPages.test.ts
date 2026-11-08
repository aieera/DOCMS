// The steps of Find & redact and Apply that ask pdf.js for a page (Task 13): which pages may carry
// a region, which matches become regions, and the size each page is measured in. A page that cannot
// be read or checked is never guessed: a Mark skips (and counts) it, an Apply sends nothing.
import { describe, expect, it } from 'vitest'

import type { OCRPage } from '@/api/ocr'
import { measurePages, pageAllowed, PageSizeMismatchError, planMarks, UnmeasuredPageError } from '../redactionPages'
import { fakePage, pagedPdf, type FakePage } from './pdfFakes'

type Pdf = Parameters<typeof pageAllowed>[0]
const asPdf = (pages: FakePage[]) => pagedPdf(pages) as unknown as Pdf

function ocrPage(n: number, text: string, words: Array<{ start: number; end: number; x0: number }>, size = { w: 612, h: 792 }): OCRPage {
  return {
    id: `o${n}`,
    version_id: 'v1',
    page_number: n,
    text_content: text,
    confidence: 1,
    bounding_boxes: [],
    word_boxes: words.length
      ? { page_width: size.w, page_height: size.h, words: words.map((w) => ({ ...w, y0: 90, x1: w.x0 + 30, y1: 102 })) }
      : [],
    created_at: '',
  }
}

const cropped: FakePage = { ...fakePage(), view: [18, 18, 594, 774] }

describe('pageAllowed', () => {
  it('allows a plain page, refuses a rotated or cropped one unless BB-403 is on, and a page it cannot read', async () => {
    const pdf = asPdf([fakePage(), fakePage(612, 792, 270), cropped])
    expect(await pageAllowed(pdf, 1, false)).toBe(true)
    expect(await pageAllowed(pdf, 2, false)).toBe(false)
    expect(await pageAllowed(pdf, 3, false)).toBe(false)
    expect(await pageAllowed(pdf, 2, true)).toBe(true)
    expect(await pageAllowed(pdf, 9, true)).toBe(false)
  })
})

describe('planMarks', () => {
  const pages = [
    ocrPage(1, 'SSN one SSN', [{ start: 0, end: 3, x0: 72 }, { start: 4, end: 7, x0: 110 }, { start: 8, end: 11, x0: 150 }]),
    ocrPage(2, 'SSN two', [{ start: 0, end: 3, x0: 72 }]),
    ocrPage(3, 'SSN scanned', []), // the Surya path writes no word boxes
    ocrPage(4, 'SSN lost', [{ start: 4, end: 8, x0: 72 }]), // the worker could not place "SSN"
  ]
  const matches = [
    { page: 1, start: 0, end: 3 },
    { page: 1, start: 8, end: 11 },
    { page: 2, start: 0, end: 3 },
    { page: 3, start: 0, end: 3 },
    { page: 4, start: 0, end: 3 },
    { page: 5, start: 0, end: 3 },
  ]

  it('marks the matches it can place and counts every other one', async () => {
    const pdf = asPdf([fakePage(), fakePage(612, 792, 90), fakePage(), fakePage(), fakePage()])
    const { regions, skipped } = await planMarks(pdf, pages, matches, false)
    expect(regions).toEqual([
      { page: 1, source: 'find', box: { x: 72 / 612, y: 90 / 792, w: 30 / 612, h: 12 / 792 } },
      { page: 1, source: 'find', box: { x: 150 / 612, y: 90 / 792, w: 30 / 612, h: 12 / 792 } },
    ])
    // Page 2 is rotated, page 3 has no word boxes, page 4 lost the word, page 5 has no OCR page.
    expect(skipped).toBe(4)
  })

  it('marks the rotated page too once BB-403 lifts the guard', async () => {
    const pdf = asPdf([fakePage(), fakePage(612, 792, 90), fakePage(), fakePage(), fakePage()])
    const { regions, skipped } = await planMarks(pdf, pages, matches, true)
    expect(regions.map((r) => r.page)).toEqual([1, 1, 2])
    expect(skipped).toBe(3)
  })
})

describe('measurePages', () => {
  it('measures each page once: the OCR page size first, else pdf.js at scale 1', async () => {
    const pdf = asPdf([fakePage(), fakePage(595.28, 841.89)])
    const ocr = [ocrPage(1, 'SSN', [{ start: 0, end: 3, x0: 72 }], { w: 612, h: 792 })]
    const sizes = await measurePages(pdf, ocr, [1, 2, 1, 2], false)
    expect([...sizes]).toEqual([
      [1, { width: 612, height: 792 }],
      [2, { width: 595.28, height: 841.89 }],
    ])
  })

  // B-M9: the regions are measured in the OCR page's size (the burn's frame), drawn on pdf.js's
  // page: when the two disagree by more than a point, a box would land elsewhere, so the page is
  // refused (fail closed) and named.
  it('refuses a page whose OCR size differs from pdf.js’s by more than 1 pt, naming it', async () => {
    const pdf = asPdf([fakePage(), fakePage()])
    const ocr = [
      ocrPage(1, 'SSN', [{ start: 0, end: 3, x0: 72 }], { w: 612.6, h: 791.4 }),
      ocrPage(2, 'SSN', [{ start: 0, end: 3, x0: 72 }], { w: 595.28, h: 841.89 }),
    ]
    expect([...(await measurePages(pdf, ocr, [1], false))]).toEqual([[1, { width: 612.6, height: 791.4 }]])
    const refused = measurePages(pdf, ocr, [1, 2], false)
    await expect(refused).rejects.toEqual(new PageSizeMismatchError(2))
    await expect(refused).rejects.toBeInstanceOf(UnmeasuredPageError)
    await expect(measurePages(pdf, [ocrPage(1, 'SSN', [{ start: 0, end: 3, x0: 72 }], { w: 612, h: 794 })], [1], false)).rejects.toEqual(
      new PageSizeMismatchError(1),
    )
  })

  it('refuses a page it may not redact, or cannot read, naming it', async () => {
    const pdf = asPdf([fakePage(), cropped])
    await expect(measurePages(pdf, [], [1, 2], false)).rejects.toEqual(new UnmeasuredPageError(2))
    await expect(measurePages(pdf, [], [1, 3], false)).rejects.toBeInstanceOf(UnmeasuredPageError)
    await expect(measurePages(pdf, [], [2], true)).resolves.toEqual(new Map([[2, { width: 612, height: 792 }]]))
  })
})
