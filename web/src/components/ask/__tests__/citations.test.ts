import { describe, it, expect } from 'vitest'

import type { Citation } from '@/api/doc-qa'
import { citedCitations, findMarkers, groupSources, referencedMarkers } from '../citations'
import { formatPageRefs, lastSection } from '../citations'

const cite = (marker: number | undefined, doc: string, extra: Partial<Citation> = {}): Citation => ({
  chunk_index: 0,
  text: '',
  similarity_score: 0.5,
  document_id: doc,
  document_title: `Title ${doc}`,
  version_id: `v-${doc}`,
  marker,
  workspace_id: 'ws-1',
  ...extra,
})

describe('referencedMarkers', () => {
  it('reads [n], runs like [1][3] and the comma list [2, 4]', () => {
    expect([...referencedMarkers('Renews yearly [1]. Ends in May [1][3]; see also [2, 4].')].sort()).toEqual([1, 2, 3, 4])
  })

  it('ignores a Markdown link label, footnotes and bracketed words', () => {
    expect([...referencedMarkers('See [5](https://x.example) and [^6] and [note] and [12345].')]).toEqual([])
  })

  it('is empty for an answer that cites nothing', () => {
    expect(referencedMarkers('I couldn’t find this in your documents.').size).toBe(0)
    expect(referencedMarkers('').size).toBe(0)
  })

  // Review M1: the same rules as the service (rag.py `_iter_markers`), so the chips the client keeps
  // are the markers the service renumbered.
  it('ignores brackets inside inline code and fenced blocks', () => {
    expect([...referencedMarkers('Use `items[1]` here [2].\n\n```js\nconst a = arr[3]\n```\n~~~\nb[4]\n~~~')]).toEqual([2])
    // An unterminated fence runs to the end.
    expect([...referencedMarkers('Before [1].\n```\nx[2] and [3]')]).toEqual([1])
  })

  it('counts a marker glued to a word only when it cannot be an index or a name', () => {
    expect([...referencedMarkers('A claim[1], year 2024[2] and الإيرادات[3].')]).toEqual([1, 2, 3])
    for (const literal of ['scan[1].pdf', 'my_list[1] grows', 'obj.items[1] grows', 'arr[1]=5', 'x[1](y)', 'a[1]b', 'v[1]_x']) {
      expect([...referencedMarkers(literal)], literal).toEqual([])
    }
    // A free-standing marker before the same characters is still one: the rule is for glued brackets.
    expect([...referencedMarkers('See [1].pdf and [2]= and end [3].')]).toEqual([1, 2, 3])
  })
})

describe('findMarkers', () => {
  it('returns each marker with its span and numbers, lists split', () => {
    expect(findMarkers('A [1] and claim[2, 3].')).toEqual([
      { start: 2, end: 5, numbers: [1] },
      { start: 15, end: 21, numbers: [2, 3] },
    ])
  })
})

describe('citedCitations', () => {
  const all = [cite(1, 'a'), cite(2, 'b'), cite(3, 'c'), cite(4, 'a')]

  it('keeps only the citations whose marker the answer uses', () => {
    expect(citedCitations(all, 'PDFs are A [1] and C [3].').map((c) => c.marker)).toEqual([1, 3])
  })

  it('keeps none when the answer cites none', () => {
    expect(citedCitations(all, 'No sources were needed.')).toEqual([])
  })

  it('drops a marker that matches no citation without failing', () => {
    expect(citedCitations(all, 'Only [9].')).toEqual([])
  })

  it('keeps every citation of a legacy answer whose citations carry no marker (nothing to match them on)', () => {
    const legacy = [cite(undefined, 'a'), cite(undefined, 'b')]
    expect(citedCitations(legacy, 'Old answer without markers.')).toEqual(legacy)
  })
})

describe('groupSources', () => {
  it('groups by document, collecting markers and pages in order', () => {
    const groups = groupSources(
      [cite(1, 'a', { page: 3 }), cite(2, 'b'), cite(4, 'a', { page: 1 }), cite(5, 'a', { page: 3 })],
      'Untitled document',
    )
    expect(groups).toEqual([
      { id: 'a', title: 'Title a', markers: [1, 4, 5], pages: [1, 3], workspaceId: 'ws-1' },
      { id: 'b', title: 'Title b', markers: [2], pages: [], workspaceId: 'ws-1' },
    ])
  })

  it('names a title-less document with the fallback and takes a later title or workspace', () => {
    const groups = groupSources(
      [
        cite(1, 'a', { document_title: '', workspace_id: null }),
        cite(2, 'a', { document_title: 'Lease.pdf', workspace_id: 'ws-9' }),
      ],
      'Untitled document',
    )
    expect(groups[0]).toMatchObject({ title: 'Lease.pdf', workspaceId: 'ws-9', markers: [1, 2] })
    expect(groupSources([cite(1, 'z', { document_title: undefined })], 'Untitled')[0].title).toBe('Untitled')
  })

  it('numbers legacy citations without a marker 1, 2, … per document', () => {
    const groups = groupSources([cite(undefined, 'a'), cite(undefined, 'b'), cite(undefined, 'a')], 'U')
    expect(groups.map((g) => g.markers)).toEqual([[1], [2]])
  })
})

describe('groupSources — section path', () => {
  it('keeps the first non-empty section of a document', () => {
    const groups = groupSources(
      [cite(1, 'a', { section_path: null }), cite(2, 'a', { section_path: '' }), cite(3, 'a', { section_path: 'Article 5' }), cite(4, 'a', { section_path: 'Article 6' })],
      'U',
    )
    expect(groups[0].sectionPath).toBe('Article 5')
  })

  it('has none when no citation names one', () => {
    expect(groupSources([cite(1, 'a')], 'U')[0].sectionPath).toBeUndefined()
    expect(groupSources([cite(1, 'a', { section_path: null })], 'U')[0].sectionPath).toBeUndefined()
  })
})

describe('formatPageRefs', () => {
  it.each([
    [[3], { kind: 'p', text: '3' }],
    [[2, 3], { kind: 'pp', text: '2, 3' }],
    [[2, 3, 4], { kind: 'pp', text: '2–4' }],
    [[1, 3, 4, 5, 9], { kind: 'pp', text: '1, 3–5, 9' }],
    [[1, 2, 4, 5, 6, 8, 9], { kind: 'pp', text: '1, 2, 4–6, 8, 9' }],
    [[2, 5], { kind: 'pp', text: '2, 5' }],
  ])('%j', (pages, expected) => {
    expect(formatPageRefs(pages)).toEqual(expected)
  })

  it('has nothing to say about no pages', () => {
    expect(formatPageRefs([])).toBeNull()
  })

  it('joins with the separator it is given', () => {
    expect(formatPageRefs([1, 3, 4, 5, 9], '، ')).toEqual({ kind: 'pp', text: '1، 3–5، 9' })
  })
})

describe('lastSection', () => {
  it.each([
    ['Article 5 / Section 5.2', 'Section 5.2'],
    ['Part II > Article 5 > Section 5.2', 'Section 5.2'],
    ['Part II > Article 5 / Section 5.2', 'Section 5.2'],
    ['Article 5', 'Article 5'],
    ['Article 5 /', 'Article 5'],
    ['  Article 5  ', 'Article 5'],
    [' / > ', ''],
    ['', ''],
  ])('%j reads %j', (path, shown) => {
    expect(lastSection(path)).toBe(shown)
  })
})
