import { describe, expect, it } from 'vitest'

import {
  advanceFold,
  findInPages,
  foldDone,
  foldForSearch,
  makeTextRenderer,
  markItemHtml,
  ocrPageTexts,
  pdfPageText,
  searchIndexed,
  startFold,
  stepIndex,
  foldSnapshot,
} from '../findText'

// Every piece of a match carries the match's start in the page text (`data-find`), so the viewer
// can mark the current match's pieces.
const MARK = (start: number) =>
  `<mark class="rounded-[2px] bg-chart-5/35 text-inherit data-[current=true]:ring-2 data-[current=true]:ring-chart-5" data-find="${start}">`

describe('foldForSearch', () => {
  it('lower-cases, drops accents and maps every folded index back to the original', () => {
    const { folded, map } = foldForSearch('Résumé')
    expect(folded).toBe('resume')
    expect(map).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('drops the marks of a decomposed letter and keeps the map on the original offsets', () => {
    // "E" + combining acute, "t", "e" + combining acute: five UTF-16 units become three letters.
    const { folded, map } = foldForSearch('Été')
    expect(folded).toBe('ete')
    expect(map).toEqual([0, 2, 3])
  })

  it('drops Arabic vowel marks (harakat)', () => {
    const { folded, map } = foldForSearch('المَدرسة')
    expect(folded).toBe('المدرسة')
    expect(map).toEqual([0, 1, 2, 4, 5, 6, 7])
  })

  it('reads a precomposed letter and a combining mark as the same letter', () => {
    expect(foldForSearch('é').folded).toBe(foldForSearch('é').folded)
  })

  it('treats every kind of whitespace as a space, so a phrase matches across a line break', () => {
    expect(foldForSearch('a\nb c\td').folded).toBe('a b c d')
  })

  it('maps an astral character to its own offset', () => {
    const { folded, map } = foldForSearch('a😀b')
    expect(folded).toBe('a😀b')
    // The emoji is two UTF-16 units in the folded text as well, both mapped to its start.
    expect(map).toEqual([0, 1, 1, 3])
  })

  it('is empty for an empty string', () => {
    expect(foldForSearch('')).toEqual({ folded: '', map: [] })
  })

  it('folds every ASCII character as the general path does (lower case, any whitespace as a space)', () => {
    for (let code = 0; code < 0x80; code++) {
      const ch = String.fromCharCode(code)
      const expected = /\s/.test(ch) ? ' ' : ch.toLocaleLowerCase()
      expect(foldForSearch(ch), `U+${code.toString(16)}`).toEqual({ folded: expected, map: [0] })
    }
  })

  it('folds a mix of ASCII and other text with offsets in the original', () => {
    // "Åb" is A + ring above (a mark) after the ASCII 'x': the fast path must not shift the map.
    expect(foldForSearch('xA\u030Aby')).toEqual({ folded: 'xaby', map: [0, 1, 3, 4] })
  })

  it.each([
    ['ZWNJ', '\u200C'],
    ['ZWJ', '\u200D'],
    ['LRM', '\u200E'],
    ['RLM', '\u200F'],
    ['soft hyphen', '\u00AD'],
    ['tatweel', '\u0640'],
  ])('drops %s, keeping the map on the original offsets', (_name, ch) => {
    expect(foldForSearch(`a${ch}b${ch}${ch}c`)).toEqual({ folded: 'abc', map: [0, 2, 5] })
  })
})

describe('findInPages', () => {
  it('ignores case and Latin accents, with offsets in the original text', () => {
    expect(findInPages(['Résumé and resume'], 'RESUME').matches).toEqual([
      { page: 1, start: 0, end: 6 },
      { page: 1, start: 11, end: 17 },
    ])
  })

  it('ignores Arabic harakat, with offsets in the original text', () => {
    expect(findInPages(['في المَدرسة'], 'المدرسة').matches).toEqual([{ page: 1, start: 3, end: 11 }])
  })

  it.each([
    ['ZWNJ', '\u200C'],
    ['ZWJ', '\u200D'],
    ['LRM', '\u200E'],
    ['RLM', '\u200F'],
    ['soft hyphen', '\u00AD'],
  ])('finds a word through %s in the text, with the offsets of the original', (_name, ch) => {
    const text = `x in${ch}ter${ch}national y`
    const [m] = findInPages([text], 'international').matches
    expect(text.slice(m.start, m.end)).toBe(`in${ch}ter${ch}national`)
    expect(findInPages([text], `in${ch}ternational`).matches).toEqual([m])
  })

  it('finds an Arabic word written with tatweel, and one written without it through text that has it', () => {
    const stretched = 'كتــاب'
    expect(findInPages([`ال${stretched}`], 'كتاب').matches).toEqual([{ page: 1, start: 2, end: 8 }])
    expect(findInPages(['كتاب'], stretched).matches).toEqual([{ page: 1, start: 0, end: 4 }])
  })

  it('finds a query typed with accents in text without them', () => {
    expect(findInPages(['cafe'], 'café').matches).toEqual([{ page: 1, start: 0, end: 4 }])
  })

  it('takes the combining marks that trail a match into the match', () => {
    // "re" + "e" + combining acute + "sume": the mark belongs to the letter before it.
    const text = 'resésume'
    const [m] = findInPages([text], 'rese').matches
    expect(m).toEqual({ page: 1, start: 0, end: 5 })
    expect(text.slice(m.start, m.end)).toBe('resé')
  })

  it('numbers the pages from 1 and lists the matches in reading order', () => {
    const { matches } = findInPages(['one two one', 'two', '', 'one'], 'one')
    expect(matches).toEqual([
      { page: 1, start: 0, end: 3 },
      { page: 1, start: 8, end: 11 },
      { page: 4, start: 0, end: 3 },
    ])
  })

  it('does not overlap matches', () => {
    expect(findInPages(['aaaa'], 'aa').matches).toEqual([
      { page: 1, start: 0, end: 2 },
      { page: 1, start: 2, end: 4 },
    ])
  })

  it('finds a phrase that wraps onto the next line', () => {
    expect(findInPages(['Master\nServices Agreement'], 'master services').matches).toEqual([{ page: 1, start: 0, end: 15 }])
  })

  it('searches the query without the space around it', () => {
    expect(findInPages(['a b'], '  b ').matches).toEqual([{ page: 1, start: 2, end: 3 }])
  })

  it('ignores whitespace-only queries', () => expect(findInPages(['a b'], '   ').matches).toEqual([]))
  it('ignores a query that is only accents', () => expect(findInPages(['a b'], '́').matches).toEqual([]))
  it('finds nothing in no pages', () => expect(findInPages([], 'a')).toEqual({ matches: [], capped: false }))

  it('caps at 1000', () => {
    expect(findInPages(['a'.repeat(1500)], 'a')).toMatchObject({ capped: true, matches: expect.any(Array) })
    expect(findInPages(['a'.repeat(1500)], 'a').matches).toHaveLength(1000)
  })

  it('is not capped by exactly 1000 matches', () => {
    expect(findInPages(['a'.repeat(1000)], 'a')).toMatchObject({ capped: false })
    expect(findInPages(['a'.repeat(1000)], 'a').matches).toHaveLength(1000)
  })

  it('takes a cap of its own', () => {
    const r = findInPages(['a a a a'], 'a', 3)
    expect(r.capped).toBe(true)
    expect(r.matches).toHaveLength(3)
  })
})

describe('pdfPageText', () => {
  it('joins the items and breaks the line after an item that ends one', () => {
    expect(pdfPageText([{ str: 'Hello', hasEOL: true }, { str: 'World' }])).toEqual({
      text: 'Hello\nWorld',
      itemStarts: [0, 6],
    })
  })

  it('has no text for no items', () => {
    expect(pdfPageText([])).toEqual({ text: '', itemStarts: [] })
  })
})

describe('markItemHtml', () => {
  it('escapes text-layer content', () =>
    expect(markItemHtml('<img src=x onerror=alert(1)>', 0, [])).toBe('&lt;img src=x onerror=alert(1)&gt;'))

  it('escapes every character that HTML reads', () => {
    expect(markItemHtml(`& < > " '`, 0, [])).toBe('&amp; &lt; &gt; &quot; &#39;')
  })

  it('wraps the part of the item a range covers, escaped', () => {
    expect(markItemHtml('a<b>c', 10, [[11, 14]])).toBe(`a${MARK(11)}&lt;b&gt;</mark>c`)
  })

  it('marks the part of a range that falls inside the item, from either side', () => {
    expect(markItemHtml('hello', 10, [[8, 12]])).toBe(`${MARK(8)}he</mark>llo`)
    expect(markItemHtml('hello', 10, [[13, 20]])).toBe(`hel${MARK(13)}lo</mark>`)
  })

  it('leaves an item that no range touches as plain text', () => {
    expect(markItemHtml('hello', 10, [[0, 10], [15, 20]])).toBe('hello')
  })

  it('marks several ranges in one item', () => {
    expect(markItemHtml('abcabc', 0, [[0, 1], [3, 5]])).toBe(`${MARK(0)}a</mark>bc${MARK(3)}ab</mark>c`)
  })
})

describe('stepIndex', () => {
  it('wraps around', () => {
    expect(stepIndex(2, 3, 1)).toBe(0)
    expect(stepIndex(0, 3, -1)).toBe(2)
    expect(stepIndex(0, 3, 1)).toBe(1)
    expect(stepIndex(0, 1, 1)).toBe(0)
  })

  it('stays at 0 when there is nothing to step through', () => {
    expect(stepIndex(0, 0, 1)).toBe(0)
  })
})

describe('ocrPageTexts', () => {
  const p = (page_number: number, text_content: string, corrected_text?: string | null) => ({ page_number, text_content, corrected_text })

  it('lays the pages out by their number, so a find match names the page the viewer shows', () => {
    expect(ocrPageTexts([p(1, 'one'), p(3, 'three')], false)).toEqual(['one', '', 'three'])
  })

  it('reads a reviewer correction in place of the engine text, unless the engine text is asked for', () => {
    const pages = [p(1, 'engine', 'corrected')]
    expect(ocrPageTexts(pages, false)).toEqual(['corrected'])
    expect(ocrPageTexts(pages, true)).toEqual(['engine'])
  })

  it('ignores a page with no usable number', () => {
    expect(ocrPageTexts([p(0, 'zero'), p(-1, 'neg'), p(2, 'two')], false)).toEqual(['', 'two'])
  })
})

describe('makeTextRenderer', () => {
  const data = {
    ranges: new Map([[1, [[6, 11] as const]]]),
    starts: new Map([[1, [0, 6]]]),
  }

  it('marks the part of an item that a match covers, by the item index', () => {
    const render = makeTextRenderer(() => data)
    expect(render({ pageIndex: 0, pageNumber: 1, itemIndex: 1, str: 'World' } as never)).toBe(`${MARK(6)}World</mark>`)
    expect(render({ pageIndex: 0, pageNumber: 1, itemIndex: 0, str: 'Hello' } as never)).toBe('Hello')
  })

  it('escapes a page it knows nothing about', () => {
    const render = makeTextRenderer(() => data)
    expect(render({ pageIndex: 4, pageNumber: 5, itemIndex: 0, str: '<b>' } as never)).toBe('&lt;b&gt;')
  })

  it('reads the data when it is called, not when it was made', () => {
    let current = data
    const render = makeTextRenderer(() => current)
    current = { ranges: new Map(), starts: new Map() }
    expect(render({ pageIndex: 0, pageNumber: 1, itemIndex: 1, str: 'World' } as never)).toBe('World')
  })
})

// A-M2: a long text is folded a slice at a time, so the first query on a 2 MiB file does not freeze
// the tab. The slices must add up to exactly what folding the whole text at once gives.
describe('startFold / advanceFold (A-M2)', () => {
  const MIXED = [
    'Résumé of the Master  Services\tAgreement\n',
    'المَدرسةُ الكَبيرة ـــ ',
    'e\u0301t\u00e9 \u200Bzero\u200D-width \u00ADsoft',
    ' 😀 pair 𝒜 and Ünï',
  ]
  const whole = (texts: readonly string[]) => texts.map((t) => foldForSearch(t))

  it.each([1, 2, 3, 7, 50, 10_000])('folds slices of %i characters to exactly what folding in one go gives', (budget) => {
    const job = startFold(MIXED)
    let calls = 0
    while (!foldDone(job)) {
      advanceFold(job, budget)
      calls++
      if (calls > 10_000) throw new Error('never finishes')
    }
    const snap = foldSnapshot(job)
    const expected = whole(MIXED)
    snap.forEach((page, i) => {
      expect(page.folded).toBe(expected[i].folded)
      expect(page.map).toEqual(expected[i].map)
      expect(page.length).toBe(MIXED[i].length)
    })
  })

  it('does at most the budget in a call (a surrogate pair is never split, so one more at most)', () => {
    const text = 'x'.repeat(100)
    const job = startFold([text])
    advanceFold(job, 30)
    expect(foldSnapshot(job)[0].folded).toHaveLength(30)
    expect(foldDone(job)).toBe(false)
    advanceFold(job, 30)
    expect(foldSnapshot(job)[0].folded).toHaveLength(60)

    const pairs = startFold(['😀'.repeat(5)])
    advanceFold(pairs, 1)
    // one pair is two UTF-16 units: the slice takes it whole
    expect(foldSnapshot(pairs)[0].length).toBe(2)
    expect(foldSnapshot(pairs)[0].folded).toBe('😀')
  })

  it('is done at once for no pages and for pages with no text', () => {
    expect(foldDone(startFold([]))).toBe(true)
    expect(foldDone(startFold(['', '']))).toBe(true)
    const job = startFold(['', 'ab', ''])
    expect(foldDone(job)).toBe(false)
    advanceFold(job, 5)
    expect(foldDone(job)).toBe(true)
  })

  it('goes on to the next page when a page ends inside a slice', () => {
    const job = startFold(['ab', 'cd', 'ef'])
    advanceFold(job, 3)
    expect(foldSnapshot(job).map((p) => p.folded)).toEqual(['ab', 'c', ''])
    advanceFold(job, 100)
    expect(foldSnapshot(job).map((p) => p.folded)).toEqual(['ab', 'cd', 'ef'])
    expect(foldDone(job)).toBe(true)
  })

  it('snapshots a page that is not folded yet as the part read so far, so no match runs to the end of the full text', () => {
    // 12 characters, 8 folded: "ab" ends the folded part. Its match ends at 8, not at the end of the whole text.
    const job = startFold(['xx xx ab, yy'])
    advanceFold(job, 8)
    const snap = foldSnapshot(job)
    expect(snap[0].length).toBe(8)
    expect(searchIndexed(snap, 'ab').matches).toEqual([{ page: 1, start: 6, end: 8 }])
    advanceFold(job, 100)
    expect(searchIndexed(foldSnapshot(job), 'ab').matches).toEqual([{ page: 1, start: 6, end: 8 }])
  })

  it('a snapshot keeps the text folded so far as it was', () => {
    const job = startFold(['abcdef'])
    advanceFold(job, 3)
    const early = foldSnapshot(job)
    advanceFold(job, 3)
    expect(early[0].folded).toBe('abc')
    expect(early[0].length).toBe(3)
  })
})
