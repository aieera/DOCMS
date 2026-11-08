import { describe, expect, it } from 'vitest'

import { emptyWindow, nextWindow, settled, THUMB_AHEAD, THUMB_KEEP, THUMB_PARALLEL } from '../thumbnailWindow'

const sorted = (s: ReadonlySet<number>) => [...s].sort((a, b) => a - b)

describe('thumbnail window', () => {
  it('keeps the limits of the spec', () => {
    expect([THUMB_AHEAD, THUMB_KEEP, THUMB_PARALLEL]).toEqual([4, 20, 2])
  })

  it('admits two thumbnails at a time, the visible ones first', () => {
    const w = nextWindow(emptyWindow('v1'), 'v1', { first: 3, last: 5 }, 100)
    expect(sorted(w.started)).toEqual([3, 4])
    expect(sorted(w.loading)).toEqual([3, 4])
  })

  it('admits the next one as each finishes, working outwards from the visible range', () => {
    const range = { first: 3, last: 5 }
    let w = nextWindow(emptyWindow('v1'), 'v1', range, 100)
    const order: number[] = [...w.started]
    for (let i = 0; i < 20; i += 1) {
      const loading = [...w.loading][0]
      if (loading === undefined) break
      w = nextWindow(settled(w, 'v1', loading), 'v1', range, 100)
      for (const n of w.started) if (!order.includes(n)) order.push(n)
      expect(w.loading.size).toBeLessThanOrEqual(THUMB_PARALLEL)
    }
    // 3-5 are visible, then the nearest on either side; 1-9 is the whole range (3 - 4 = -1 clamps to 1).
    expect(order.slice(0, 3)).toEqual([3, 4, 5])
    expect(order.slice(3, 5).sort((a, b) => a - b)).toEqual([2, 6])
    expect(sorted(w.started)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(w.loading.size).toBe(0)
  })

  it('never reaches past the visible range by more than four, or outside the document', () => {
    let w = emptyWindow('v1')
    for (let i = 0; i < 30; i += 1) {
      w = nextWindow(w, 'v1', { first: 1, last: 3 }, 30)
      for (const n of w.loading) w = settled(w, 'v1', n)
    }
    expect(sorted(w.started)).toEqual([1, 2, 3, 4, 5, 6, 7])

    let end = emptyWindow('v1')
    for (let i = 0; i < 30; i += 1) {
      end = nextWindow(end, 'v1', { first: 29, last: 30 }, 30)
      for (const n of end.loading) end = settled(end, 'v1', n)
    }
    expect(sorted(end.started)).toEqual([25, 26, 27, 28, 29, 30])
  })

  it('releases thumbnails more than 20 away and keeps those exactly 20 away', () => {
    let w = emptyWindow('v1')
    for (let i = 0; i < 30; i += 1) {
      w = nextWindow(w, 'v1', { first: 1, last: 1 }, 100)
      for (const n of w.loading) w = settled(w, 'v1', n)
    }
    expect(sorted(w.started)).toEqual([1, 2, 3, 4, 5])

    // Visible 21..21: 21 - 20 = 1 is the farthest page kept.
    const keep = nextWindow(w, 'v1', { first: 21, last: 21 }, 100)
    expect(keep.started.has(1)).toBe(true)
    // Visible 22..22: page 1 is 21 away.
    const release = nextWindow(w, 'v1', { first: 22, last: 22 }, 100)
    expect(release.started.has(1)).toBe(false)
    expect(release.started.has(2)).toBe(true)
  })

  it('frees the slot of a thumbnail it releases while it was still loading', () => {
    const first = nextWindow(emptyWindow('v1'), 'v1', { first: 1, last: 1 }, 100)
    expect(sorted(first.loading)).toEqual([1, 2])
    const moved = nextWindow(first, 'v1', { first: 60, last: 60 }, 100)
    expect(moved.started.has(1)).toBe(false)
    expect(sorted(moved.loading)).toEqual([60, 61])
  })

  it('starts afresh for another source', () => {
    let w = nextWindow(emptyWindow('v1'), 'v1', { first: 1, last: 1 }, 10)
    w = settled(w, 'v1', 1)
    const other = nextWindow(w, 'v2', { first: 1, last: 1 }, 10)
    expect(sorted(other.started)).toEqual([1, 2])
    expect(other.key).toBe('v2')
  })

  it('compares an object key by identity (a swapped pdf.js document is another source)', () => {
    const a = {}
    const b = {}
    const w = nextWindow(emptyWindow(a), a, { first: 1, last: 1 }, 10)
    expect(nextWindow(w, a, { first: 1, last: 1 }, 10)).toBe(w)
    expect(nextWindow(w, b, { first: 1, last: 1 }, 10).key).toBe(b)
  })

  it('admits nothing without a range, and returns the same window when nothing changes', () => {
    const empty = emptyWindow('v1')
    expect(nextWindow(empty, 'v1', null, 10)).toBe(empty)

    const w = nextWindow(empty, 'v1', { first: 1, last: 1 }, 10)
    expect(nextWindow(w, 'v1', { first: 1, last: 1 }, 10)).toBe(w)
  })

  it('ignores a finish reported for another source, and one reported twice', () => {
    const w = nextWindow(emptyWindow('v2'), 'v2', { first: 1, last: 1 }, 10)
    expect(settled(w, 'v1', 1)).toBe(w)
    const once = settled(w, 'v2', 1)
    expect(sorted(once.loading)).toEqual([2])
    expect(settled(once, 'v2', 1)).toBe(once)
  })

  it('has nothing to admit for a document without pages', () => {
    const empty = emptyWindow('v1')
    expect(nextWindow(empty, 'v1', { first: 1, last: 1 }, 0)).toBe(empty)
  })
})
