import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  listClauses: vi.fn(),
}))

import { listClauses, type Clause } from '@/api/clauses'
import { QUIET, afterDebounce, clause, rows, setup, tick } from './useClauseLibrary.harness'

const mockedList = vi.mocked(listClauses)

beforeEach(() => {
  mockedList.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClauseLibrary: a library bigger than one page', () => {
  // 200 loaded rows, three of which a local search can find: two by text, one by jurisdiction.
  const localHit = clause('local-1', { name: 'Indemnification schedule' })
  const localHit2 = clause('local-2', { body_text: 'Indemnity cap applies.' })
  const euHit = clause('eu-1', { name: 'Data transfers', jurisdiction: 'EU' })
  const base = [localHit, localHit2, euHit, ...rows(197, 'base')]
  // What the server finds for "indemn": two clauses beyond the loaded 200, and `local-1` again (a newer copy).
  const serverHit1 = clause('hit-1', { name: 'Indemnity' })
  const serverHit2 = clause('hit-2', { name: 'Indemnification' })
  const serverCopy = clause('local-1', { name: 'Indemnification schedule', version: 2 })
  const ids = (list: Clause[]) => list.map((c) => c.id)

  let searchAnswer: (params: { q?: string }) => Promise<{ clauses: Clause[]; total: number }>

  async function loaded(initialQ = '') {
    const view = setup(initialQ)
    await tick(10)
    expect(view.result.current.isLoading).toBe(false)
    return view
  }

  beforeEach(() => {
    vi.useFakeTimers()
    searchAnswer = async () => ({ clauses: [serverHit1, serverHit2], total: 2 })
    mockedList.mockImplementation(async (params) =>
      params?.q ? searchAnswer(params) : { clauses: base, total: 250 },
    )
  })

  it('is incomplete, and an empty q makes no second call', async () => {
    const { result } = await loaded('')
    await tick(1000)
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ total: 250, complete: false, serverQuery: false, isSearching: false })
    expect(result.current.clauses).toHaveLength(200)
  })

  it('searches the server once the typist has paused for 250 ms, with the trimmed q', async () => {
    const { result, rerender } = await loaded()

    rerender({ q: ' indemn ' })
    await tick(249)
    expect(mockedList).toHaveBeenCalledTimes(1)

    await tick(1)
    expect(mockedList).toHaveBeenCalledTimes(2)
    expect(mockedList).toHaveBeenLastCalledWith({ q: 'indemn', limit: 200 }, QUIET)
    await tick(10)
    expect(result.current).toMatchObject({ serverQuery: true, total: 250, complete: false })
    expect(ids(result.current.clauses)).toContain('hit-1')
    expect(ids(result.current.clauses)).toContain('hit-2')
  })

  it('sends one request for a burst of keystrokes', async () => {
    const { rerender } = await loaded()
    for (const q of ['i', 'in', 'ind', 'inde']) {
      rerender({ q })
      await tick(100)
    }
    expect(mockedList).toHaveBeenCalledTimes(1)
    await tick(150)
    expect(mockedList).toHaveBeenCalledTimes(2)
    expect(mockedList).toHaveBeenLastCalledWith({ q: 'inde', limit: 200 }, QUIET)
  })

  it('goes back to the base rows the moment q is cleared, with no new call', async () => {
    const { result, rerender } = await loaded()
    rerender({ q: 'indemn' })
    await afterDebounce()
    expect(result.current.serverQuery).toBe(true)

    rerender({ q: '' })
    expect(result.current).toMatchObject({ serverQuery: false, isSearching: false })
    expect(result.current.clauses).toHaveLength(200)
    expect(mockedList).toHaveBeenCalledTimes(2)
  })

  it('treats a blank q as no search', async () => {
    const { result, rerender } = await loaded()
    rerender({ q: '   ' })
    await tick(1000)
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(result.current.serverQuery).toBe(false)
  })

  describe('what the rows are', () => {
    it('shows the local match for a partial word the server cannot find ("indemn" against whole-word search)', async () => {
      searchAnswer = async () => ({ clauses: [], total: 0 })
      const { result, rerender } = await loaded()
      rerender({ q: 'indemn' })
      await afterDebounce()
      expect(ids(result.current.clauses)).toEqual(['local-1', 'local-2'])
      expect(result.current.isError).toBe(false)
    })

    it('shows a jurisdiction hit the server does not search ("EU")', async () => {
      searchAnswer = async () => ({ clauses: [], total: 0 })
      const { result, rerender } = await loaded()
      rerender({ q: 'EU' })
      await afterDebounce()
      expect(ids(result.current.clauses)).toEqual(['eu-1'])
    })

    it('before the server answers, the rows are the local matches only, never the unfiltered 200', async () => {
      searchAnswer = () => new Promise(() => {})
      const { result, rerender } = await loaded()

      rerender({ q: 'indemn' })
      expect(result.current.serverQuery).toBe(true)
      expect(ids(result.current.clauses)).toEqual(['local-1', 'local-2'])

      await afterDebounce()
      expect(mockedList).toHaveBeenCalledTimes(2)
      expect(ids(result.current.clauses)).toEqual(['local-1', 'local-2'])

      rerender({ q: 'indemnif' })
      expect(ids(result.current.clauses)).toEqual(['local-1'])
    })

    it('is the union: server rows first in server order, then the local-only matches, de-duplicated by id', async () => {
      searchAnswer = async () => ({ clauses: [serverHit2, serverCopy, serverHit1], total: 3 })
      const { result, rerender } = await loaded()
      rerender({ q: 'indemn' })
      await afterDebounce()
      expect(ids(result.current.clauses)).toEqual(['hit-2', 'local-1', 'hit-1', 'local-2'])
      expect(result.current.clauses.find((c) => c.id === 'local-1')?.version).toBe(2)
    })

    it('does not show an earlier term\'s server rows as the answer to a new term', async () => {
      const { result, rerender } = await loaded()
      rerender({ q: 'indemn' })
      await afterDebounce()
      expect(ids(result.current.clauses)).toContain('hit-1')

      searchAnswer = () => new Promise(() => {})
      rerender({ q: 'indemnity' })
      expect(ids(result.current.clauses)).toEqual(['local-2'])
      await afterDebounce()
      expect(ids(result.current.clauses)).toEqual(['local-2'])
    })
  })

  describe('isSearching', () => {
    it('is true while the typist is still typing and while the request is in flight, and false once it has answered', async () => {
      let answer: (v: { clauses: Clause[]; total: number }) => void = () => {}
      searchAnswer = () => new Promise((resolve) => { answer = resolve })
      const { result, rerender } = await loaded()
      expect(result.current.isSearching).toBe(false)

      rerender({ q: 'indemn' })
      expect(result.current.isSearching).toBe(true)

      await afterDebounce()
      expect(mockedList).toHaveBeenCalledTimes(2)
      expect(result.current.isSearching).toBe(true)

      answer({ clauses: [serverHit1], total: 1 })
      await tick(10)
      expect(result.current.isSearching).toBe(false)
      expect(ids(result.current.clauses)).toEqual(['hit-1', 'local-1', 'local-2'])
    })

    it('is true again for the next term and false when q is cleared', async () => {
      const { result, rerender } = await loaded()
      rerender({ q: 'indemn' })
      await afterDebounce()
      expect(result.current.isSearching).toBe(false)

      rerender({ q: 'indemnity' })
      expect(result.current.isSearching).toBe(true)
      rerender({ q: '' })
      expect(result.current.isSearching).toBe(false)
    })

    it('is false when the library is complete, even while typing', async () => {
      mockedList.mockReset()
      mockedList.mockResolvedValue({ clauses: rows(2), total: 2 })
      const { result, rerender } = await loaded()
      rerender({ q: 'indemn' })
      expect(result.current.isSearching).toBe(false)
    })
  })

  it('keeps the whole loaded library in `loaded` while `clauses` narrows to q', async () => {
    const { result, rerender } = await loaded()
    const library = ids(result.current.loaded)
    rerender({ q: 'indemn' })
    await afterDebounce()
    expect(ids(result.current.clauses)).not.toEqual(library)
    expect(ids(result.current.loaded)).toEqual(library)
  })

  it('a failed search keeps the local matches, reports isError, and sends no toast of its own', async () => {
    searchAnswer = async () => { throw new Error('search down') }
    const { result, rerender } = await loaded()
    rerender({ q: 'indemn' })
    await afterDebounce()
    expect(result.current.isError).toBe(true)
    expect(result.current.isSearching).toBe(false)
    expect(ids(result.current.clauses)).toEqual(['local-1', 'local-2'])
    // The client's generic toast is silenced on the search call itself, so the page's one message is the only one.
    expect(mockedList).toHaveBeenLastCalledWith({ q: 'indemn', limit: 200 }, QUIET)
  })

  it('retries a failed search with refetch', async () => {
    searchAnswer = async () => { throw new Error('search down') }
    const { result, rerender } = await loaded()
    rerender({ q: 'indemn' })
    await afterDebounce()
    expect(result.current.isError).toBe(true)
    const calls = mockedList.mock.calls.length

    searchAnswer = async () => ({ clauses: [serverHit1], total: 1 })
    act(() => result.current.refetch())
    await tick(10)
    expect(mockedList.mock.calls.slice(calls).some(([params]) => params?.q === 'indemn')).toBe(true)
    expect(result.current.isError).toBe(false)
    expect(ids(result.current.clauses)).toEqual(['hit-1', 'local-1', 'local-2'])
  })
})
