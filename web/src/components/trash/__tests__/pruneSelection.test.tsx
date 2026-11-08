// pruneSelection / usePrunedSelection - the one rule both Trash views share:
// the selection never holds a row that is no longer shown, so a bulk action
// cannot reach a row the reader cannot see (a filter hid it, the scope changed,
// a refetch dropped it).
import { describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { pruneSelection, usePrunedSelection } from '@/components/trash/pruneSelection'

describe('pruneSelection', () => {
  it('drops the keys that are not shown', () => {
    expect([...pruneSelection(new Set(['a', 'b', 'c']), ['a', 'c'])].sort()).toEqual(['a', 'c'])
  })

  it('returns the very same set when every key is still shown (so a setState bails out)', () => {
    const selected = new Set(['a', 'b'])
    expect(pruneSelection(selected, ['a', 'b', 'c'])).toBe(selected)
  })

  it('returns the same set for an empty selection', () => {
    const selected = new Set<string>()
    expect(pruneSelection(selected, [])).toBe(selected)
  })

  it('prunes to nothing when no row is shown', () => {
    expect(pruneSelection(new Set(['a']), []).size).toBe(0)
  })
})

describe('usePrunedSelection', () => {
  it('starts empty and keeps what is selected while the rows stay shown', () => {
    const { result } = renderHook(({ keys }) => usePrunedSelection(keys), {
      initialProps: { keys: ['a', 'b', 'c'] },
    })
    expect(result.current[0].size).toBe(0)
    act(() => result.current[1](new Set(['a', 'b'])))
    expect([...result.current[0]].sort()).toEqual(['a', 'b'])
  })

  it('prunes when the shown rows narrow, and does not bring the key back when they widen again', () => {
    const { result, rerender } = renderHook(({ keys }) => usePrunedSelection(keys), {
      initialProps: { keys: ['a', 'b', 'c'] },
    })
    act(() => result.current[1](new Set(['a', 'b'])))

    // A filter hides "b".
    rerender({ keys: ['a', 'c'] })
    expect([...result.current[0]]).toEqual(['a'])

    // The filter is cleared: "b" is shown again but is not selected again.
    rerender({ keys: ['a', 'b', 'c'] })
    expect([...result.current[0]]).toEqual(['a'])
  })

  it('never exposes a stale key, not even for one render', () => {
    const seen: string[][] = []
    const { result, rerender } = renderHook(
      ({ keys }) => {
        const out = usePrunedSelection(keys)
        seen.push([...out[0]])
        return out
      },
      { initialProps: { keys: ['a', 'b'] } },
    )
    act(() => result.current[1](new Set(['a', 'b'])))
    seen.length = 0
    rerender({ keys: ['a'] })
    expect(seen.every((s) => !s.includes('b'))).toBe(true)
  })

  it('keeps the selection identity while nothing changes', () => {
    const { result, rerender } = renderHook(({ keys }) => usePrunedSelection(keys), {
      initialProps: { keys: ['a', 'b'] },
    })
    act(() => result.current[1](new Set(['a'])))
    const before = result.current[0]
    rerender({ keys: ['a', 'b'] })
    expect(result.current[0]).toBe(before)
  })

  it('clears with an empty set', () => {
    const { result } = renderHook(({ keys }) => usePrunedSelection(keys), { initialProps: { keys: ['a'] } })
    act(() => result.current[1](new Set(['a'])))
    act(() => result.current[1](new Set()))
    expect(result.current[0].size).toBe(0)
  })
})
