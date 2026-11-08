// The redaction maths (Task 13): a box drawn or found on the page, as a fraction of the page, and
// the region the server burns, in PDF points from the top-left of the page with a 0-based page.
// The frames were checked against PyMuPDF 1.24.10 (the burn's library): on a page whose rotation is
// 0 its word boxes, its `page.rect` and `add_redact_annot` all measure from the top-left of the
// CropBox, as pdf.js's viewport does; on a rotated page the word boxes and the burn stay in the
// unrotated frame while `page.rect` (the OCR `page_width`/`page_height`) turns.
import { describe, expect, it } from 'vitest'

import type { RedactRegion } from '@/api/redaction'
import type { WordBoxPayload } from '@/lib/wordBoxes'
import {
  canRedactPage,
  dragBox,
  isTinyBox,
  localPoint,
  matchToNorm,
  pageRefusal,
  pageSize,
  rectToNorm,
  toPdfRegion,
  type NormBox,
} from '../redactionGeometry'

const LETTER = { width: 612, height: 792 }

// "SSN 1234567 rest": three words on one line, in PDF points from the top-left.
const wb612x792: WordBoxPayload = {
  page_width: 612,
  page_height: 792,
  words: [
    { start: 0, end: 3, x0: 72, y0: 90, x1: 100, y1: 102 },
    { start: 4, end: 11, x0: 104, y0: 90, x1: 160, y1: 102 },
    { start: 12, end: 16, x0: 170, y0: 90, x1: 200, y1: 102 },
  ],
}

function expectRegion(actual: RedactRegion, expected: Required<Omit<RedactRegion, 'label'>>) {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort())
  for (const [k, v] of Object.entries(expected)) expect(actual[k as keyof typeof expected]).toBeCloseTo(v, 9)
}

describe('toPdfRegion', () => {
  it('turns a fraction of page 3 into points on the 0-based page 2', () => {
    expectRegion(toPdfRegion(3, { x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, LETTER), { page: 2, x: 61.2, y: 158.4, width: 306, height: 79.2 })
  })

  it('sends the first page as page 0 (the API is 0-based, the viewer 1-based)', () => {
    expect(toPdfRegion(1, { x: 0, y: 0, w: 1, h: 1 }, LETTER)).toEqual({ page: 0, x: 0, y: 0, width: 612, height: 792 })
  })

  it('measures with the size it is given (A4 here), not a default page', () => {
    expectRegion(toPdfRegion(1, { x: 0.5, y: 0.5, w: 0.25, h: 0.25 }, { width: 595.28, height: 841.89 }), {
      page: 0,
      x: 297.64,
      y: 420.945,
      width: 148.82,
      height: 210.4725,
    })
  })

  it('refuses a region it cannot place rather than sending a wrong one', () => {
    expect(() => toPdfRegion(0, { x: 0, y: 0, w: 0.5, h: 0.5 }, LETTER)).toThrow(RangeError)
    expect(() => toPdfRegion(1.5, { x: 0, y: 0, w: 0.5, h: 0.5 }, LETTER)).toThrow(RangeError)
    expect(() => toPdfRegion(1, { x: Number.NaN, y: 0, w: 0.5, h: 0.5 }, LETTER)).toThrow(RangeError)
    expect(() => toPdfRegion(1, { x: 0, y: 0, w: 0.5, h: 0.5 }, { width: 0, height: 792 })).toThrow(RangeError)
  })
})

describe('isTinyBox (fix round 1: narrower or shorter than 0.5% of the page)', () => {
  it('ignores a click and a box thinner than 0.5% of the page either way', () => {
    expect(isTinyBox({ x: 0, y: 0, w: 0, h: 0 })).toBe(true)
    expect(isTinyBox({ x: 0, y: 0, w: 0, h: 1 })).toBe(true)
    expect(isTinyBox({ x: 0, y: 0, w: 1, h: 0.004 })).toBe(true)
    expect(isTinyBox({ x: 0, y: 0, w: 0.0049, h: 0.5 })).toBe(true)
  })

  it('keeps small boxes that are boxes', () => {
    expect(isTinyBox({ x: 0, y: 0, w: 0.05, h: 0.05 })).toBe(false)
    expect(isTinyBox({ x: 0, y: 0, w: 0.1, h: 0.1 })).toBe(false)
    expect(isTinyBox({ x: 0, y: 0, w: 0.02, h: 0.02 })).toBe(false)
    expect(isTinyBox({ x: 0, y: 0, w: 0.005, h: 0.005 })).toBe(false)
  })

  it('keeps a tight box over one line of text (an SSN in 12 pt on Letter: 70 × 12 pt)', () => {
    expect(isTinyBox({ x: 0.1, y: 0.2, w: 70 / 612, h: 12 / 792 })).toBe(false)
  })
})

describe('canRedactPage (BB-403: only where pdf.js and the burn share a frame)', () => {
  const view = [0, 0, 612, 792]
  it.each([
    [0, true],
    [90, false],
    [180, false],
    [270, false],
    [360, true],
    [-90, false],
    [-360, true],
  ])('rotation %i → %s', (rotate, ok) => {
    expect(canRedactPage({ rotate, view })).toBe(ok)
  })

  it('refuses a scaled page (/UserUnit not 1), and accepts an explicit unit of 1', () => {
    expect(canRedactPage({ rotate: 0, view, userUnit: 2 })).toBe(false)
    expect(canRedactPage({ rotate: 0, view, userUnit: 0.5 })).toBe(false)
    expect(canRedactPage({ rotate: 0, view, userUnit: 1 })).toBe(true)
  })

  it('refuses a CropBox whose origin is not (0, 0), and a page it has not measured yet', () => {
    expect(canRedactPage({ rotate: 0, view: [18, 18, 594, 774] })).toBe(false)
    expect(canRedactPage({ rotate: 0, view: [0, 18, 612, 792] })).toBe(false)
    expect(canRedactPage({ rotate: 0, view: [18, 0, 612, 792] })).toBe(false)
    expect(canRedactPage(null)).toBe(false)
  })
})

describe('pageRefusal', () => {
  const view = [0, 0, 612, 792]
  it('names why a page is refused; BB-403 lifts rotation and crop, never the unit', () => {
    expect(pageRefusal({ rotate: 0, view }, false)).toBeNull()
    expect(pageRefusal({ rotate: 90, view }, false)).toBe('rotated')
    expect(pageRefusal({ rotate: 0, view: [18, 18, 594, 774] }, false)).toBe('rotated')
    expect(pageRefusal({ rotate: 90, view }, true)).toBeNull()
    expect(pageRefusal({ rotate: 0, view, userUnit: 2 }, false)).toBe('scaled')
    expect(pageRefusal({ rotate: 0, view, userUnit: 2 }, true)).toBe('scaled')
    expect(pageRefusal({ rotate: 90, view, userUnit: 2 }, false)).toBe('scaled')
  })
})

describe('matchToNorm', () => {
  it('is the union of the word boxes a match overlaps, as a fraction of the OCR page', () => {
    expect(matchToNorm(wb612x792, 0, 11)).toEqual({ x: 72 / 612, y: 90 / 792, w: (160 - 72) / 612, h: (102 - 90) / 792 })
  })

  it('covers the whole word when the match is part of it', () => {
    expect(matchToNorm(wb612x792, 1, 2)).toEqual({ x: 72 / 612, y: 90 / 792, w: 28 / 612, h: 12 / 792 })
  })

  it('is null when no word box is under the match', () => {
    expect(matchToNorm(wb612x792, 3, 4)).toBeNull()
    expect(matchToNorm({ ...wb612x792, words: [] }, 0, 3)).toBeNull()
  })

  it('with the page text, refuses a match part of which no word box covers (it would leak that part)', () => {
    const text = 'SSN 123 456'
    const gappy: WordBoxPayload = {
      ...wb612x792,
      words: [
        { start: 0, end: 3, x0: 72, y0: 90, x1: 100, y1: 102 },
        // "123" (4..7) was dropped by the worker: its box is unknown.
        { start: 8, end: 11, x0: 140, y0: 90, x1: 160, y1: 102 },
      ],
    }
    expect(matchToNorm(gappy, 0, 11, text)).toBeNull()
    // Spaces need no box.
    expect(matchToNorm(gappy, 0, 3, text)).toEqual({ x: 72 / 612, y: 90 / 792, w: 28 / 612, h: 12 / 792 })
  })

  it('reads the word offsets as code points (the worker is Python) and the match as UTF-16', () => {
    // "😀😀😀 AB CD": each emoji is one code point but two UTF-16 units, so "AB" is 4..6 for the
    // worker and 7..9 in the browser, where "CD" is 7..9 for the worker.
    const text = '😀😀😀 AB CD'
    const words: WordBoxPayload = {
      page_width: 612,
      page_height: 792,
      words: [
        { start: 4, end: 6, x0: 100, y0: 200, x1: 120, y1: 212 },
        { start: 7, end: 9, x0: 300, y0: 400, x1: 320, y1: 412 },
      ],
    }
    const ab = text.indexOf('AB')
    expect(ab).toBe(7)
    expect(matchToNorm(words, ab, ab + 2, text)).toEqual({ x: 100 / 612, y: 200 / 792, w: 20 / 612, h: 12 / 792 })
    const cd = text.indexOf('CD')
    expect(matchToNorm(words, cd, cd + 2, text)).toEqual({ x: 300 / 612, y: 400 / 792, w: 20 / 612, h: 12 / 792 })
  })

  it('round-trips to the word box the worker recorded, whatever the page size says (the burn frame)', () => {
    // A /Rotate 90 page as the OCR worker stores it: page.rect is turned (792 × 612), the words are not.
    const rotated: WordBoxPayload = { page_width: 792, page_height: 612, words: [{ start: 0, end: 6, x0: 72, y0: 87.1, x1: 147.36, y1: 103.59 }] }
    const box = matchToNorm(rotated, 0, 6) as NormBox
    const size = pageSize(rotated, null)!
    expectRegion(toPdfRegion(4, box, size), { page: 3, x: 72, y: 87.1, width: 75.36, height: 16.49 })
  })
})

describe('rectToNorm', () => {
  it('places a candidate rectangle (word-box frame) as a fraction of the page', () => {
    expect(rectToNorm({ page: 0, x0: 72, y0: 130, x1: 220, y1: 142 }, LETTER)).toEqual({ x: 72 / 612, y: 130 / 792, w: 148 / 612, h: 12 / 792 })
  })
})

describe('pageSize', () => {
  it('takes the OCR page size first, else pdf.js at scale 1, else nothing', () => {
    expect(pageSize(wb612x792, { width: 600, height: 800 })).toEqual({ width: 612, height: 792 })
    expect(pageSize(null, { width: 600, height: 800 })).toEqual({ width: 600, height: 800 })
    expect(pageSize(undefined, null)).toBeNull()
  })

  it('on a rotated page pdf.js measures the page as shown (turned)', () => {
    // fakePage(612, 792, 90).getViewport({ scale: 1 }) in pdf.js terms: width and height swap.
    expect(pageSize(null, { width: 792, height: 612 })).toEqual({ width: 792, height: 612 })
  })
})

describe('drawing: CSS pixels to a fraction of the page to points', () => {
  // The page box on screen. At zoom 100 the page is 560 px wide; at 200, 1120. pdf.js draws the
  // canvas at the device pixel ratio, but the box and the pointer are both in CSS pixels, so the
  // ratio never enters the sums.
  const zoom100 = { left: 300, top: 120, width: 560, height: 724.7058823529412 }
  const zoom200 = { left: 40, top: -800, width: 1120, height: 1449.4117647058824 }

  it('reads a pointer relative to the page box', () => {
    expect(localPoint(356, 192.47058823529412, zoom100)).toEqual({ x: 56, y: 72.47058823529412 })
  })

  it('gives the same box at zoom 100 and 200 for the same place on the page', () => {
    const at100 = dragBox(localPoint(356, 120 + 72.47058823529412, zoom100), localPoint(636, 120 + 217.41176470588235, zoom100), zoom100)
    const at200 = dragBox(localPoint(152, -800 + 144.94117647058823, zoom200), localPoint(712, -800 + 434.8235294117647, zoom200), zoom200)
    for (const box of [at100, at200]) {
      expect(box.x).toBeCloseTo(0.1, 12)
      expect(box.y).toBeCloseTo(0.1, 12)
      expect(box.w).toBeCloseTo(0.5, 12)
      expect(box.h).toBeCloseTo(0.2, 12)
    }
  })

  it('is the same box whichever way the drag went', () => {
    const size = { width: 1000, height: 1000 }
    expect(dragBox({ x: 600, y: 300 }, { x: 100, y: 100 }, size)).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.2 })
  })

  it('stops at the edges of the page', () => {
    const size = { width: 1000, height: 1000 }
    expect(dragBox({ x: -50, y: 900 }, { x: 400, y: 1300 }, size)).toEqual({ x: 0, y: 0.9, w: 0.4, h: 0.1 })
  })

  it('lands in points on Letter at zoom 200 (1224 × 1584 CSS px)', () => {
    const rect = { left: 0, top: 0, width: 1224, height: 1584 }
    const box = dragBox(localPoint(122.4, 316.8, rect), localPoint(734.4, 475.2, rect), rect)
    expectRegion(toPdfRegion(3, box, LETTER), { page: 2, x: 61.2, y: 158.4, width: 306, height: 79.2 })
  })
})
