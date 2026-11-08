import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, waitFor } from '@testing-library/react'

vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  listClauses: vi.fn(),
}))

import { listClauses } from '@/api/clauses'
import { QUIET, rows, setup, tick } from './useClauseLibrary.harness'

const mockedList = vi.mocked(listClauses)

beforeEach(() => {
  mockedList.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useClauseLibrary: a library that fits in one page', () => {
  it('makes one call for the first 200 clauses and reports a complete library', async () => {
    mockedList.mockResolvedValue({ clauses: rows(2), total: 2 })
    const { result } = setup()
    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(mockedList).toHaveBeenCalledWith({ limit: 200 }, QUIET)
    expect(result.current).toMatchObject({ total: 2, complete: true, serverQuery: false, isError: false })
    expect(result.current.clauses.map((c) => c.id)).toEqual(['r-0', 'r-1'])
  })

  it('never calls the server for a typed q: the page filters the rows itself', async () => {
    vi.useFakeTimers()
    mockedList.mockResolvedValue({ clauses: rows(2), total: 2 })
    const { result, rerender } = setup()
    await tick(10)
    expect(result.current.isLoading).toBe(false)
    rerender({ q: 'indemn' })
    await tick(1000)
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(result.current.serverQuery).toBe(false)
    expect(result.current.clauses).toHaveLength(2)
  })

  it('reads a total the gateway sent as a string', async () => {
    mockedList.mockResolvedValue({ clauses: rows(2), total: '2' as unknown as number })
    const { result } = setup()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.total).toBe(2)
    expect(result.current.complete).toBe(true)
  })
})

describe('useClauseLibrary: failure', () => {
  it('reports a rejected base call as isError and calls again on refetch', async () => {
    mockedList.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ clauses: rows(1), total: 1 })
    const { result } = setup()
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.clauses).toEqual([])
    expect(result.current.isLoading).toBe(false)
    expect(mockedList).toHaveBeenCalledTimes(1)

    act(() => result.current.refetch())
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.isError).toBe(false))
    expect(result.current.clauses).toHaveLength(1)
  })
})
