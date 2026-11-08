import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useMediaQuery } from '@/hooks/useMediaQuery'

// A matchMedia whose answer the test sets, and whose listeners it can fire.
function fakeMatchMedia(initial: boolean) {
  let matches = initial
  const listeners = new Set<() => void>()
  const mql = (query: string) =>
    ({
      get matches() {
        return matches
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }) as unknown as MediaQueryList
  return {
    mql: vi.fn(mql),
    set(next: boolean) {
      matches = next
      listeners.forEach((fn) => fn())
    },
    listeners,
  }
}

const original = window.matchMedia
afterEach(() => {
  window.matchMedia = original
})

describe('useMediaQuery', () => {
  it('answers the query on the first render', () => {
    const fake = fakeMatchMedia(true)
    window.matchMedia = fake.mql
    const { result } = renderHook(() => useMediaQuery('(max-width: 640px)'))
    expect(result.current).toBe(true)
    expect(fake.mql).toHaveBeenCalledWith('(max-width: 640px)')
  })

  it('follows the query when it changes, and stops listening on unmount', () => {
    const fake = fakeMatchMedia(false)
    window.matchMedia = fake.mql
    const { result, unmount } = renderHook(() => useMediaQuery('(max-width: 640px)'))
    expect(result.current).toBe(false)
    act(() => fake.set(true))
    expect(result.current).toBe(true)
    unmount()
    expect(fake.listeners.size).toBe(0)
  })

  it('is false where there is no matchMedia', () => {
    // @ts-expect-error: a browser without it
    window.matchMedia = undefined
    const { result } = renderHook(() => useMediaQuery('(max-width: 640px)'))
    expect(result.current).toBe(false)
  })
})
