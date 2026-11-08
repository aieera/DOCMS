import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useSingleFlight } from '../useSingleFlight'

describe('useSingleFlight', () => {
  it('lets the first call start and turns the next ones away until it is done', () => {
    const { result } = renderHook(() => useSingleFlight())
    expect(result.current.start()).toBe(true)
    expect(result.current.start()).toBe(false)
    expect(result.current.start()).toBe(false)
    result.current.done()
    expect(result.current.start()).toBe(true)
  })

  it('is free again after done, however often done is called', () => {
    const { result } = renderHook(() => useSingleFlight())
    result.current.done()
    result.current.done()
    expect(result.current.start()).toBe(true)
  })

  it('keeps one slot across renders, and the same functions to hand to a mutation', () => {
    const { result, rerender } = renderHook(() => useSingleFlight())
    const first = result.current
    expect(first.start()).toBe(true)
    rerender()
    expect(result.current).toBe(first)
    expect(result.current.start()).toBe(false)
  })

  it('gives each caller its own slot', () => {
    const a = renderHook(() => useSingleFlight())
    const b = renderHook(() => useSingleFlight())
    expect(a.result.current.start()).toBe(true)
    expect(b.result.current.start()).toBe(true)
  })
})
