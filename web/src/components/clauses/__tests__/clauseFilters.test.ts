import { describe, expect, it } from 'vitest'

import type { Clause } from '@/api/clauses'
import { NO_JURISDICTION, matchClauses, navCounts, statusCounts } from '../clauseFilters'

let seq = 0
function clause(over: Partial<Clause> = {}): Clause {
  seq += 1
  return {
    id: `c-${seq}`,
    name: `Clause ${seq}`,
    body_text: 'Body text.',
    jurisdiction: '',
    tags: [],
    version: 1,
    approved_at: null,
    created_by: 'u-1',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

const ids = (list: Clause[]) => list.map((c) => c.id)

describe('matchClauses', () => {
  const indemn = clause({ id: 'indemn', name: 'Indemnification — mutual', body_text: 'Each party shall hold harmless.', jurisdiction: 'US-CA', tags: ['liability', 'mutual'] })
  const gdpr = clause({ id: 'gdpr', name: 'Data processing', body_text: 'The processor acts on documented instructions.', jurisdiction: 'EU', tags: ['privacy'], approved_at: '2026-10-02T00:00:00Z' })
  const plain = clause({ id: 'plain', name: 'Governing law', body_text: 'This agreement is governed by local law.', jurisdiction: '', tags: [] })
  const us = clause({ id: 'us', name: 'Notices', body_text: 'Notices are in writing.', jurisdiction: 'US', tags: ['mutual'], category: 'Admin' })
  const all = [indemn, gdpr, plain, us]

  it('returns everything, in order, for an empty filter', () => {
    expect(ids(matchClauses(all, {}))).toEqual(['indemn', 'gdpr', 'plain', 'us'])
  })

  it('does not return the input array itself', () => {
    expect(matchClauses(all, {})).not.toBe(all)
  })

  it('q is a case-insensitive substring over name, body, jurisdiction and tags', () => {
    expect(ids(matchClauses(all, { q: 'INDEMNIF' }))).toEqual(['indemn'])
    expect(ids(matchClauses(all, { q: 'documented instructions' }))).toEqual(['gdpr'])
    expect(ids(matchClauses(all, { q: 'eu' }))).toEqual(['gdpr'])
    expect(ids(matchClauses(all, { q: 'Privacy' }))).toEqual(['gdpr'])
    expect(ids(matchClauses(all, { q: 'mutual' }))).toEqual(['indemn', 'us'])
  })

  it('ignores whitespace around q and treats a blank q as no filter', () => {
    expect(ids(matchClauses(all, { q: '  notices ' }))).toEqual(['us'])
    expect(ids(matchClauses(all, { q: '   ' }))).toHaveLength(4)
    expect(ids(matchClauses(all, { q: '' }))).toHaveLength(4)
  })

  it('q does not treat regex characters as syntax', () => {
    expect(matchClauses(all, { q: '.*' })).toEqual([])
    expect(ids(matchClauses([clause({ id: 'dot', name: 'Section 1.2 (a)' })], { q: '1.2 (a' }))).toEqual(['dot'])
  })

  it('jurisdiction and tag are exact matches', () => {
    expect(ids(matchClauses(all, { jurisdiction: 'US' }))).toEqual(['us'])
    expect(ids(matchClauses(all, { jurisdiction: 'US-CA' }))).toEqual(['indemn'])
    expect(ids(matchClauses(all, { jurisdiction: 'us' }))).toEqual([])
    expect(ids(matchClauses(all, { tag: 'mutual' }))).toEqual(['indemn', 'us'])
    expect(ids(matchClauses(all, { tag: 'mutu' }))).toEqual([])
  })

  it('NO_JURISDICTION matches the clauses with an empty jurisdiction', () => {
    expect(ids(matchClauses(all, { jurisdiction: NO_JURISDICTION }))).toEqual(['plain'])
  })

  it('NO_JURISDICTION also matches a jurisdiction the service left out', () => {
    const missing = { ...clause({ id: 'missing' }), jurisdiction: undefined } as unknown as Clause
    expect(ids(matchClauses([missing, indemn], { jurisdiction: NO_JURISDICTION }))).toEqual(['missing'])
  })

  it('category is an exact match and a clause without one never matches', () => {
    expect(ids(matchClauses(all, { category: 'Admin' }))).toEqual(['us'])
    expect(ids(matchClauses(all, { category: 'admin' }))).toEqual([])
  })

  it('status uses clauseStatusOf', () => {
    expect(ids(matchClauses(all, { status: 'approved' }))).toEqual(['gdpr'])
    expect(ids(matchClauses(all, { status: 'draft' }))).toEqual(['indemn', 'plain', 'us'])
  })

  it('combines every filter with AND and keeps input order', () => {
    expect(ids(matchClauses(all, { tag: 'mutual', status: 'draft' }))).toEqual(['indemn', 'us'])
    expect(ids(matchClauses(all, { tag: 'mutual', jurisdiction: 'US', q: 'notice' }))).toEqual(['us'])
    expect(ids(matchClauses(all, { tag: 'mutual', jurisdiction: 'EU' }))).toEqual([])
    expect(ids(matchClauses([us, indemn], { tag: 'mutual' }))).toEqual(['us', 'indemn'])
  })

  it('survives a clause whose tags the service sent as null', () => {
    const nullTags = { ...clause({ id: 'nt', name: 'No tags' }), tags: null } as unknown as Clause
    expect(ids(matchClauses([nullTags], { q: 'no tags' }))).toEqual(['nt'])
    expect(matchClauses([nullTags], { tag: 'x' })).toEqual([])
  })
})

describe('navCounts', () => {
  const list = [
    clause({ jurisdiction: 'US-CA', tags: ['mutual', 'liability'], category: 'Risk' }),
    clause({ jurisdiction: 'EU', tags: ['privacy', 'mutual'], category: 'Data', approved_at: '2026-10-02T00:00:00Z' }),
    clause({ jurisdiction: 'US', tags: ['mutual'], category: 'Risk' }),
    clause({ jurisdiction: '', tags: ['liability'] }),
    clause({ jurisdiction: 'EU', tags: [] }),
  ]

  it('lists jurisdictions alphabetically with the none bucket last', () => {
    expect(navCounts(list).jurisdictions).toEqual([
      { value: 'EU', count: 2 },
      { value: 'US', count: 1 },
      { value: 'US-CA', count: 1 },
      { value: NO_JURISDICTION, count: 1 },
    ])
  })

  it('has no none bucket when every clause has a jurisdiction', () => {
    const counts = navCounts([clause({ jurisdiction: 'EU' }), clause({ jurisdiction: 'US' })])
    expect(counts.jurisdictions.map((j) => j.value)).toEqual(['EU', 'US'])
  })

  it('lists tags by count descending, then alphabetically', () => {
    expect(navCounts(list).tags).toEqual([
      { value: 'mutual', count: 3 },
      { value: 'liability', count: 2 },
      { value: 'privacy', count: 1 },
    ])
    const ties = navCounts([clause({ tags: ['b'] }), clause({ tags: ['c'] }), clause({ tags: ['a'] })])
    expect(ties.tags.map((x) => x.value)).toEqual(['a', 'b', 'c'])
  })

  it('counts a tag once per clause even when the clause repeats it, and skips empty tags', () => {
    const counts = navCounts([clause({ tags: ['x', 'x', ''] })])
    expect(counts.tags).toEqual([{ value: 'x', count: 1 }])
  })

  it('lists categories alphabetically and leaves out the empty one', () => {
    expect(navCounts(list).categories).toEqual([
      { value: 'Data', count: 1 },
      { value: 'Risk', count: 2 },
    ])
    expect(navCounts([clause(), clause({ category: '' })]).categories).toEqual([])
  })

  it('is empty for an empty library', () => {
    expect(navCounts([])).toEqual({ jurisdictions: [], tags: [], categories: [] })
  })

  it('does not depend on any filter: it counts the whole list it is given', () => {
    // The caller passes every loaded clause; q, status and the other groups never narrow a group.
    expect(navCounts(list).jurisdictions.reduce((n, j) => n + j.count, 0)).toBe(list.length)
  })
})

describe('statusCounts', () => {
  const list = [
    clause({ jurisdiction: 'US', tags: ['mutual'], category: 'Risk', approved_at: '2026-10-02T00:00:00Z' }),
    clause({ jurisdiction: 'US', tags: ['mutual'], category: 'Risk' }),
    clause({ jurisdiction: 'EU', tags: ['privacy'], category: 'Data', approved_at: '2026-10-02T00:00:00Z' }),
    clause({ jurisdiction: '', tags: ['mutual'] }),
  ]

  it('counts all, approved and draft over the whole list for an empty filter', () => {
    expect(statusCounts(list, {})).toEqual({ all: 4, approved: 2, draft: 2 })
  })

  it('honours jurisdiction, tag and category', () => {
    expect(statusCounts(list, { jurisdiction: 'US' })).toEqual({ all: 2, approved: 1, draft: 1 })
    expect(statusCounts(list, { tag: 'mutual' })).toEqual({ all: 3, approved: 1, draft: 2 })
    expect(statusCounts(list, { category: 'Data' })).toEqual({ all: 1, approved: 1, draft: 0 })
    expect(statusCounts(list, { jurisdiction: NO_JURISDICTION })).toEqual({ all: 1, approved: 0, draft: 1 })
    expect(statusCounts(list, { jurisdiction: 'US', tag: 'privacy' })).toEqual({ all: 0, approved: 0, draft: 0 })
  })

  it('is all zeros for an empty library', () => {
    expect(statusCounts([], {})).toEqual({ all: 0, approved: 0, draft: 0 })
  })
})

// The old dialogs saved these as typed and the service does not trim; the URL parser does, so a value
// is compared and counted trimmed or its nav item would promise rows the press cannot find.
describe('values saved with a stray space', () => {
  const padded = [
    clause({ id: 'a', jurisdiction: 'US ', tags: [' nda', 'nda'] }),
    clause({ id: 'b', jurisdiction: 'US', tags: ['nda '] }),
    clause({ id: 'c', jurisdiction: '   ', tags: ['  '] }),
  ]

  it('matches a stored value with spaces round it', () => {
    expect(matchClauses(padded, { jurisdiction: 'US' }).map((c) => c.id)).toEqual(['a', 'b'])
    expect(matchClauses(padded, { tag: 'nda' }).map((c) => c.id)).toEqual(['a', 'b'])
  })

  it('reads a jurisdiction of spaces as none', () => {
    expect(matchClauses(padded, { jurisdiction: NO_JURISDICTION }).map((c) => c.id)).toEqual(['c'])
  })

  it('counts one nav item per trimmed value, so the figure is what the press shows', () => {
    const { jurisdictions, tags } = navCounts(padded)
    expect(jurisdictions).toEqual([{ value: 'US', count: 2 }, { value: NO_JURISDICTION, count: 1 }])
    expect(tags).toEqual([{ value: 'nda', count: 2 }])
  })

  it('counts status under the same reading', () => {
    expect(statusCounts(padded, { jurisdiction: 'US' }).all).toBe(2)
  })
})
