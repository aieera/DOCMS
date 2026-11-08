// A capped library sends jurisdiction and tag to the service, which answers them exactly (measured
// against clauses_handler.go on a real Postgres): `?jurisdiction=` empty means no filter, a value is
// matched as stored (case and spaces count), `total` follows the filters, `limit` over 200 means 50.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  listClauses: vi.fn(),
}))

import { listClauses, type Clause, type ListClausesParams } from '@/api/clauses'
import { NO_JURISDICTION } from '../clauseFilters'
import { QUIET, afterDebounce, clause, rows, setup, tick } from './useClauseLibrary.harness'

const mockedList = vi.mocked(listClauses)
const ids = (list: Clause[]) => list.map((c) => c.id)

// 200 loaded rows, of 250: one in DE, one that is DE with a stray space (the service's exact match
// cannot find it), one in the tag "nda". The rest of DE lies beyond the loaded 200.
const loadedDe = clause('loaded-de', { jurisdiction: 'DE', name: 'Recent German clause' })
const paddedDe = clause('padded-de', { jurisdiction: 'DE ', name: 'Padded German clause' })
const loadedNda = clause('loaded-nda', { tags: ['nda'] })
const none = clause('no-jurisdiction', { jurisdiction: '' })
const base = [loadedDe, paddedDe, loadedNda, none, ...rows(196, 'base').map((c) => ({ ...c, jurisdiction: 'US' }))]

const olderDe = clause('older-de', { jurisdiction: 'DE', name: 'Older Frankfurt venue clause' })
const olderDeDraft = clause('older-de-2', { jurisdiction: 'DE', approved_at: '2026-10-02T00:00:00Z' })
const olderNda = clause('older-nda', { jurisdiction: 'FR', tags: ['nda'] })

type Answer = { clauses: Clause[]; total: number }
let answer: (params: ListClausesParams) => Promise<Answer>

async function loaded(q = '', scope?: { jurisdiction?: string; tag?: string }) {
  const view = setup(q, scope)
  await tick(10)
  await tick(10)
  return view
}

const calls = () => mockedList.mock.calls.map(([params]) => params)

beforeEach(() => {
  vi.useFakeTimers()
  mockedList.mockReset()
  answer = async (params) => {
    if (params.q) return { clauses: [olderDe], total: 1 }
    if (params.jurisdiction === 'DE') return { clauses: [loadedDe, olderDe, olderDeDraft], total: 3 }
    if (params.tag === 'nda') return { clauses: [loadedNda, olderNda], total: 2 }
    return { clauses: base, total: 250 }
  }
  mockedList.mockImplementation(async (params = {}) => answer(params))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClauseLibrary: jurisdiction and tag in a capped library', () => {
  it('leaves a complete library to the page: one read, however the filters stand', async () => {
    answer = async () => ({ clauses: [loadedDe, none], total: 2 })
    const { result } = await loaded('', { jurisdiction: 'DE', tag: 'nda' })
    await tick(1000)
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(result.current).toMatchObject({ complete: true, serverQuery: false, exhaustive: true })
  })

  it('asks the service for a jurisdiction, at once, at the service\'s full page size', async () => {
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(calls()).toEqual([{ limit: 200 }, { jurisdiction: 'DE', limit: 200 }])
    expect(mockedList).toHaveBeenLastCalledWith({ jurisdiction: 'DE', limit: 200 }, QUIET)
    expect(result.current.serverQuery).toBe(true)
  })

  it('asks for a tag, and for both together (the service ANDs them)', async () => {
    await loaded('', { tag: 'nda' })
    expect(calls()).toContainEqual({ tag: 'nda', limit: 200 })
    mockedList.mockClear()
    await loaded('', { jurisdiction: 'DE', tag: 'nda' })
    expect(calls()).toContainEqual({ jurisdiction: 'DE', tag: 'nda', limit: 200 })
  })

  it('shows the service\'s rows first, then the loaded matches it cannot see, without repeats', async () => {
    const { result } = await loaded('', { jurisdiction: 'DE' })
    // `padded-de` is stored as "DE ": exact on the service, trimmed here, so only the local rows hold it.
    expect(ids(result.current.clauses)).toEqual(['loaded-de', 'older-de', 'older-de-2', 'padded-de'])
    expect(result.current).toMatchObject({ isSearching: false, isError: false })
  })

  it('shows the loaded matches at once, and reports the read as under way', async () => {
    let finish: (value: Answer) => void = () => {}
    answer = (params) =>
      params.jurisdiction
        ? new Promise((resolve) => { finish = resolve })
        : Promise.resolve({ clauses: base, total: 250 })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(ids(result.current.clauses)).toEqual(['loaded-de', 'padded-de'])
    expect(result.current.isSearching).toBe(true)

    finish({ clauses: [loadedDe, olderDe], total: 2 })
    await tick(10)
    expect(ids(result.current.clauses)).toEqual(['loaded-de', 'older-de', 'padded-de'])
    expect(result.current.isSearching).toBe(false)
  })

  it('never sends "No jurisdiction": it has no server form and the page filters the loaded rows', async () => {
    const { result } = await loaded('', { jurisdiction: NO_JURISDICTION })
    await tick(1000)
    expect(calls()).toEqual([{ limit: 200 }])
    expect(result.current).toMatchObject({ serverQuery: false, exhaustive: false })
  })

  it('still sends the tag beside "No jurisdiction"', async () => {
    await loaded('', { jurisdiction: NO_JURISDICTION, tag: 'nda' })
    expect(calls()).toEqual([{ limit: 200 }, { tag: 'nda', limit: 200 }])
  })

  it('counts status over the filter\'s rows: `inScope` holds them whatever q is', async () => {
    const { result, rerender } = await loaded('', { jurisdiction: 'DE' })
    expect(ids(result.current.inScope)).toEqual(['loaded-de', 'older-de', 'older-de-2', 'padded-de'])

    rerender({ q: 'frankfurt', scope: { jurisdiction: 'DE' } })
    await afterDebounce()
    expect(ids(result.current.inScope)).toEqual(['loaded-de', 'older-de', 'older-de-2', 'padded-de'])
    // The nav stays over the first read.
    expect(result.current.loaded).toHaveLength(200)
  })

  it('without a server filter `inScope` is the loaded rows', async () => {
    const { result } = await loaded()
    expect(result.current.inScope).toBe(result.current.loaded)
  })

  it('drops the service\'s rows when the filter is cleared', async () => {
    const { result, rerender } = await loaded('', { jurisdiction: 'DE' })
    rerender({ q: '', scope: undefined })
    await tick(10)
    expect(result.current.serverQuery).toBe(false)
    expect(result.current.clauses).toHaveLength(200)
    expect(ids(result.current.clauses)).not.toContain('older-de')
  })

  it('keeps the loaded matches and reports a failure when the filter read fails', async () => {
    answer = (params) =>
      params.jurisdiction ? Promise.reject(new Error('boom')) : Promise.resolve({ clauses: base, total: 250 })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(ids(result.current.clauses)).toEqual(['loaded-de', 'padded-de'])
    expect(result.current.isError).toBe(true)
    expect(result.current.exhaustive).toBe(false)
  })

  it('does not dim the rows for a refresh of a filter already on screen', async () => {
    const { client, result } = await loaded('', { jurisdiction: 'DE' })
    let finish: (value: Answer) => void = () => {}
    answer = () => new Promise((resolve) => { finish = resolve })
    void client.invalidateQueries({ queryKey: ['clauses', 'search'] })
    await tick(1)
    expect(client.isFetching()).toBeGreaterThan(0)
    expect(result.current.isSearching).toBe(false)
    finish({ clauses: [loadedDe], total: 1 })
    await tick(10)
  })

  it('reads the filter again on refetch', async () => {
    const { result } = await loaded('', { jurisdiction: 'DE' })
    mockedList.mockClear()
    result.current.refetch()
    await tick(10)
    expect(calls()).toEqual(expect.arrayContaining([{ limit: 200 }, { jurisdiction: 'DE', limit: 200 }]))
  })
})

describe('useClauseLibrary: the filters merged with a search', () => {
  it('sends q with the filters once the typist has paused, and only then', async () => {
    const { rerender } = await loaded('', { jurisdiction: 'DE' })
    rerender({ q: 'frankfurt', scope: { jurisdiction: 'DE' } })
    await tick(249)
    expect(calls()).not.toContainEqual({ q: 'frankfurt', jurisdiction: 'DE', limit: 200 })
    await tick(1)
    expect(calls()).toContainEqual({ q: 'frankfurt', jurisdiction: 'DE', limit: 200 })
  })

  it('finds a partial word among the filter\'s rows, beyond the loaded 200', async () => {
    answer = async (params) => {
      if (params.q) return { clauses: [], total: 0 } // "frankf" is not a whole word
      if (params.jurisdiction) return { clauses: [loadedDe, olderDe], total: 2 }
      return { clauses: base, total: 250 }
    }
    const { result } = await loaded('frankf', { jurisdiction: 'DE' })
    await afterDebounce()
    expect(ids(result.current.clauses)).toEqual(['older-de'])
  })

  it('puts the service\'s ranked rows first, then the local-only matches, without repeats', async () => {
    const hit = clause('hit', { jurisdiction: 'DE', name: 'German venue' })
    answer = async (params) => {
      if (params.q) return { clauses: [hit, loadedDe], total: 2 }
      if (params.jurisdiction) return { clauses: [loadedDe, olderDe], total: 2 }
      return { clauses: base, total: 250 }
    }
    const { result } = await loaded('german', { jurisdiction: 'DE' })
    await afterDebounce()
    expect(ids(result.current.clauses)).toEqual(['hit', 'loaded-de', 'padded-de'])
  })

  it('a failed search under a filter leaves the filter\'s matches', async () => {
    answer = async (params) => {
      if (params.q) throw new Error('boom')
      if (params.jurisdiction) return { clauses: [loadedDe, olderDe], total: 2 }
      return { clauses: base, total: 250 }
    }
    const { result } = await loaded('frankfurt', { jurisdiction: 'DE' })
    await afterDebounce()
    expect(ids(result.current.clauses)).toEqual(['older-de'])
    expect(result.current.isError).toBe(true)
  })

  it('searches without the filter when the filter has no server form', async () => {
    const { rerender } = await loaded('', { jurisdiction: NO_JURISDICTION })
    rerender({ q: 'frankfurt', scope: { jurisdiction: NO_JURISDICTION } })
    await afterDebounce()
    expect(calls()).toContainEqual({ q: 'frankfurt', limit: 200 })
  })
})

describe('useClauseLibrary: `exhaustive`, whether an empty list proves there is nothing', () => {
  it('is false for a capped library with no server filter', async () => {
    const { result } = await loaded()
    expect(result.current.exhaustive).toBe(false)
  })

  it('is true once a filter\'s whole answer is here, and false while it is on its way', async () => {
    let finish: (value: Answer) => void = () => {}
    answer = (params) =>
      params.jurisdiction
        ? new Promise((resolve) => { finish = resolve })
        : Promise.resolve({ clauses: base, total: 250 })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.exhaustive).toBe(false)
    finish({ clauses: [loadedDe], total: 1 })
    await tick(10)
    expect(result.current.exhaustive).toBe(true)
  })

  it('is false when the filter is capped too: the service holds 250 and sent 200', async () => {
    answer = async (params) =>
      params.jurisdiction ? { clauses: rows(200, 'de'), total: '250' as unknown as number } : { clauses: base, total: 250 }
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.exhaustive).toBe(false)
  })
})
