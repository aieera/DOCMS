// computeHighlights (SP5 Task 13): the lifecycle and concentration rows of the Reports Overview,
// first match per row, on the boundaries the spec names (the 50% line is exact, never rounded).
import { describe, expect, it } from 'vitest'

import { hlRow as row } from './overviewFixtures'

const OF_TOTAL = 'reports.hl.of_total_note'

describe('lifecycle', () => {
  /** A library of 1000 whose remaining documents are archived (a state no rule reads). */
  const lib = (...states: Array<[string, number]>) => {
    const known = states.reduce((n, [, c]) => n + c, 0)
    return [...states.map(([state, count]) => ({ state, count })), { state: 'archived', count: 1000 - known }]
  }

  it('says every document is a draft', () => {
    const h = row('lifecycle', { lifecycle: [{ state: 'draft', count: 1000 }] })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_all_draft')
    expect(h.noteKey).toBe('reports.hl.lifecycle_all_draft_note')
  })

  it('sums the two wire spellings of one state, so a mix of them can still be all drafts', () => {
    const h = row('lifecycle', {
      lifecycle: [{ state: 'draft', count: 300 }, { state: 'LIFECYCLE_STATE_DRAFT', count: 700 }],
    })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_all_draft')
  })

  it('does not show the drafts row under half (499 of 1000)', () => {
    expect(row('lifecycle', { lifecycle: lib(['draft', 499]) })).toBeUndefined()
  })

  it('shows the drafts row at exactly half (500 of 1000)', () => {
    const h = row('lifecycle', { lifecycle: lib(['draft', 500]) })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_drafts')
    expect(h.noteKey).toBe(OF_TOTAL)
    expect(h.values).toEqual({ percent: '50%', count: 500, total: '1,000' })
  })

  it('reads the proto wire value LIFECYCLE_STATE_DRAFT', () => {
    const h = row('lifecycle', { lifecycle: lib(['LIFECYCLE_STATE_DRAFT', 600]) })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_drafts')
    expect(h.values.percent).toBe('60%')
  })

  it('counts documents in review, even when drafts are few', () => {
    const h = row('lifecycle', { lifecycle: lib(['in_review', 10], ['draft', 100]) })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_review')
    expect(h.noteKey).toBe('reports.hl.lifecycle_review_note')
    expect(h.values).toEqual({ count: 10 })
    expect(row('lifecycle', { lifecycle: lib(['LIFECYCLE_STATE_IN_REVIEW', 1]) })!.values).toEqual({ count: 1 })
  })

  it('says most documents are approved at half active (500 of 1000), not under it', () => {
    const h = row('lifecycle', { lifecycle: lib(['active', 500]) })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_approved')
    expect(h.noteKey).toBe(OF_TOTAL)
    expect(h.values).toEqual({ count: 500, total: '1,000' })
    expect(row('lifecycle', { lifecycle: lib(['active', 499]) })).toBeUndefined()
  })

  it('reads the legacy "published" as active', () => {
    expect(row('lifecycle', { lifecycle: lib(['published', 700]) })!.titleKey).toBe('reports.hl.lifecycle_approved')
  })

  it('counts a state it does not know toward the total, so it cannot inflate the draft share', () => {
    // Without the unknown 500 the drafts would be all of 500 documents.
    const h = row('lifecycle', { lifecycle: [{ state: 'draft', count: 500 }, { state: 'quarantined', count: 500 }] })!
    expect(h.titleKey).toBe('reports.hl.lifecycle_drafts')
    expect(h.values).toEqual({ percent: '50%', count: 500, total: '1,000' })
  })

  it('counts documents with no state toward the total as well', () => {
    const h = row('lifecycle', {
      lifecycle: [{ state: 'draft', count: 500 }, { state: 'LIFECYCLE_STATE_UNSPECIFIED', count: 250 }, { state: '', count: 250 }],
    })!
    expect(h.values.total).toBe('1,000')
  })

  it('takes the first matching rule: all-draft, drafts, review, approved', () => {
    expect(row('lifecycle', { lifecycle: lib(['draft', 600], ['in_review', 400]) })!.titleKey).toBe('reports.hl.lifecycle_drafts')
    expect(row('lifecycle', { lifecycle: lib(['active', 600], ['in_review', 10]) })!.titleKey).toBe('reports.hl.lifecycle_review')
  })

  it('has no row for an empty library, a zero total or counts that are not numbers', () => {
    expect(row('lifecycle', { lifecycle: [] })).toBeUndefined()
    expect(row('lifecycle', { lifecycle: [{ state: 'draft', count: 0 }] })).toBeUndefined()
    expect(row('lifecycle', { lifecycle: [{ state: 'draft', count: Number.NaN }] })).toBeUndefined()
  })

  it('has no row when nothing rules (a library mostly archived, nothing in review)', () => {
    expect(row('lifecycle', { lifecycle: lib(['draft', 100], ['active', 100]) })).toBeUndefined()
  })
})

describe('concentration', () => {
  const ws = (...counts: Array<[string, number]>) => counts.map(([name, documents]) => ({ name, documents }))
  const isolated = (s: string) => `⁨${s}⁩`

  it('needs at least two workspaces', () => {
    expect(row('concentration', { workspaces: ws(['Contracts', 40]) })).toBeUndefined()
    expect(row('concentration', { workspaces: [] })).toBeUndefined()
  })

  it('needs a library with documents in it', () => {
    expect(row('concentration', { workspaces: ws(['A', 0], ['B', 0]) })).toBeUndefined()
  })

  it('needs the largest to hold half: 49.9% is not enough, 50% is', () => {
    expect(row('concentration', { workspaces: ws(['A', 499], ['B', 300], ['C', 201]) })).toBeUndefined()
    expect(row('concentration', { workspaces: ws(['A', 500], ['B', 300], ['C', 200]) })!.values.percent).toBe('50%')
  })

  it('names the largest workspace, isolated, with its share and counts', () => {
    const h = row('concentration', { workspaces: ws(['Contracts', 5], ['Legal', 5]) })!
    expect(h.id).toBe('concentration')
    expect(h.titleKey).toBe('reports.hl.concentration')
    expect(h.noteKey).toBe(OF_TOTAL)
    expect(h.values).toEqual({ percent: '50%', name: isolated('Contracts'), count: 5, total: '10' })
  })

  it('isolates an Arabic name from the sentence around it', () => {
    const h = row('concentration', { workspaces: ws(['العقود', 8], ['Legal', 2]) })!
    expect(h.values.name).toBe(isolated('العقود'))
    expect(h.values.percent).toBe('80%')
  })

  it('names the one empty workspace', () => {
    const h = row('concentration', { workspaces: ws(['A', 6], ['B', 4], ['Archive', 0]) })!
    expect(h.noteKey).toBe('reports.hl.concentration_note_empty')
    expect(h.values).toEqual({
      percent: '60%', name: isolated('A'), docs: '6', total: '10', count: 1, empty: isolated('Archive'),
    })
  })

  it('counts several empty workspaces without naming them', () => {
    const h = row('concentration', { workspaces: ws(['A', 6], ['B', 4], ['X', 0], ['Y', 0]) })!
    expect(h.noteKey).toBe('reports.hl.concentration_note_empty')
    expect(h.values).toEqual({ percent: '60%', name: isolated('A'), docs: '6', total: '10', count: 2 })
    expect(h.values).not.toHaveProperty('empty')
  })

  it('keeps the first of two equal largest workspaces', () => {
    expect(row('concentration', { workspaces: ws(['First', 5], ['Second', 5]) })!.values.name).toBe(isolated('First'))
  })

  it('rounds the printed share only, never the test against half', () => {
    expect(row('concentration', { workspaces: ws(['A', 2], ['B', 1]) })!.values.percent).toBe('67%')
  })

  it('has no row when a count is not a number: that is unknown, not empty', () => {
    expect(row('concentration', { workspaces: ws(['A', 9], ['B', Number.NaN]) })).toBeUndefined()
  })
})
