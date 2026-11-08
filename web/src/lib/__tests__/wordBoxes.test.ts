import { describe, expect, it } from 'vitest'

import { parseWordBoxes } from '../wordBoxes'

const word = { start: 0, end: 5, x0: 72, y0: 90, x1: 110, y1: 102 }

describe('parseWordBoxes', () => {
  it('reads the wrapper the OCR worker writes', () => {
    const parsed = parseWordBoxes({ page_width: 612, page_height: 792, words: [word] })
    expect(parsed?.words).toHaveLength(1)
    expect(parsed).toMatchObject({ page_width: 612, page_height: 792 })
    expect(parsed?.words[0]).toEqual(word)
  })

  it('has nothing usable in the legacy empty array, an absent value or a non-object', () => {
    expect(parseWordBoxes([])).toBeNull()
    expect(parseWordBoxes(null)).toBeNull()
    expect(parseWordBoxes(undefined)).toBeNull()
    expect(parseWordBoxes('boxes')).toBeNull()
  })

  it('needs a page size above zero', () => {
    expect(parseWordBoxes({ page_width: 0, page_height: 792, words: [] })).toBeNull()
    expect(parseWordBoxes({ page_width: 612, page_height: -1, words: [] })).toBeNull()
    expect(parseWordBoxes({ page_width: '612', page_height: 792, words: [] })).toBeNull()
    expect(parseWordBoxes({ page_width: Number.NaN, page_height: 792, words: [] })).toBeNull()
  })

  it('drops a word with a missing or non-finite coordinate and keeps the rest', () => {
    const parsed = parseWordBoxes({
      page_width: 612,
      page_height: 792,
      words: [word, { ...word, x1: undefined }, { ...word, y0: Number.POSITIVE_INFINITY }, null, 'x'],
    })
    expect(parsed?.words).toEqual([word])
  })

  it('passes an inverted or negative box through as it came: it checks the shape, not the geometry', () => {
    const inverted = { start: 9, end: 2, x0: 110, y0: 102, x1: 72, y1: -90 }
    expect(parseWordBoxes({ page_width: 612, page_height: 792, words: [inverted] })?.words).toEqual([inverted])
  })

  it('keeps a page that has a size but no words array', () => {
    expect(parseWordBoxes({ page_width: 612, page_height: 792 })?.words).toEqual([])
  })
})
