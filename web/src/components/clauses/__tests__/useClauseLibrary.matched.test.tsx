// `matched`: how many clauses the service holds for what it was asked, when that is more than it
// sent. It belongs to the rows on screen, so it comes from the read behind them, and it stays
// undefined until that read has answered: an earlier read's figure is not this one's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  listClauses: vi.fn(),
}))

import { listClauses, type Clause, type ListClausesParams } from '@/api/clauses'
import { NO_JURISDICTION } from '../clauseFilters'
import { afterDebounce, clause, rows, setup, tick } from './useClauseLibrary.harness'

const mockedList = vi.mocked(listClauses)

const base = rows(200, 'base')
const page = (n: number, prefix: string, jurisdiction = 'DE') => rows(n, prefix).map((c) => ({ ...c, jurisdiction }))

type Answer = { clauses: Clause[]; total: number }
let answer: (params: ListClausesParams) => Promise<Answer>

async function loaded(q = '', scope?: { jurisdiction?: string; tag?: string }) {
  const view = setup(q, scope)
  await tick(10)
  await tick(10)
  return view
}

beforeEach(() => {
  vi.useFakeTimers()
  mockedList.mockReset()
  answer = async (params) => {
    if (params.q) return { clauses: page(200, 'hit'), total: 230 }
    if (params.jurisdiction === 'DE') return { clauses: page(200, 'de'), total: 250 }
    if (params.jurisdiction === 'FR') return { clauses: page(3, 'fr', 'FR'), total: 3 }
    return { clauses: base, total: 400 }
  }
  mockedList.mockImplementation(async (params = {}) => answer(params))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClauseLibrary: `matched`', () => {
  it('is undefined for a library that fits in one read, whatever the filters', async () => {
    answer = async () => ({ clauses: [clause('a', { jurisdiction: 'DE' })], total: 1 })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.matched).toBeUndefined()
  })

  it('is the library\'s total when no filter or search stands', async () => {
    const { result } = await loaded()
    expect(result.current.matched).toBe(400)
  })

  it('is the filter\'s total when the filter holds more than it sent', async () => {
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.clauses).toHaveLength(200)
    expect(result.current.matched).toBe(250)
  })

  it('reads a gateway total sent as a string', async () => {
    answer = async () => ({ clauses: page(200, 'de'), total: '250' as unknown as number })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.matched).toBe(250)
  })

  it('is undefined when the service sent all the filter holds', async () => {
    const { result } = await loaded('', { jurisdiction: 'FR' })
    expect(result.current.clauses).toHaveLength(3)
    expect(result.current.matched).toBeUndefined()
  })

  it('counts a padded row the service cannot see on top of its total: it is listed, and it matches', async () => {
    const padded = clause('padded', { jurisdiction: 'DE ' })
    answer = async (params) =>
      params.jurisdiction ? { clauses: page(200, 'de'), total: 250 } : { clauses: [padded, ...base.slice(1)], total: 400 }
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.clauses).toHaveLength(201)
    expect(result.current.matched).toBe(251)
  })

  it('is undefined while the filter\'s read is on its way, not the library\'s figure', async () => {
    answer = (params) =>
      params.jurisdiction ? new Promise(() => {}) : Promise.resolve({ clauses: base, total: 400 })
    const { result } = await loaded('', { jurisdiction: 'DE' })
    expect(result.current.isSearching).toBe(true)
    expect(result.current.matched).toBeUndefined()
  })

  it('takes the search\'s total under a search, and counts the local-only matches', async () => {
    const local = clause('local', { name: 'Indemnity schedule' })
    answer = async (params) =>
      params.q ? { clauses: page(200, 'hit'), total: 230 } : { clauses: [local, ...base.slice(1)], total: 400 }
    const { result } = await loaded('indemn')
    await afterDebounce()
    expect(result.current.clauses).toHaveLength(201)
    expect(result.current.matched).toBe(231)
  })

  it('is undefined when the search sent all it holds, even over a capped filter', async () => {
    answer = async (params) => {
      if (params.q) return { clauses: page(2, 'hit'), total: 2 }
      if (params.jurisdiction) return { clauses: page(200, 'de'), total: 250 }
      return { clauses: base, total: 400 }
    }
    const { result } = await loaded('indemn', { jurisdiction: 'DE' })
    await afterDebounce()
    expect(result.current.matched).toBeUndefined()
  })

  it('is undefined while a search is on its way, and after one that failed', async () => {
    answer = async (params) => {
      if (params.q) throw new Error('boom')
      return { clauses: base, total: 400 }
    }
    const { result } = await loaded('indemn')
    expect(result.current.matched).toBeUndefined()
    await afterDebounce()
    expect(result.current.isError).toBe(true)
    expect(result.current.matched).toBeUndefined()
  })

  it('stays the library\'s total under "No jurisdiction": the page says what it narrowed', async () => {
    const { result } = await loaded('', { jurisdiction: NO_JURISDICTION })
    expect(result.current.matched).toBe(400)
  })
})
