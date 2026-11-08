import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

import type { Clause } from '@/api/clauses'
import { clauseKeys, patchClauseInCaches } from '../useClauseLibrary'

function clause(id: string, over: Partial<Clause> = {}): Clause {
  return {
    id,
    name: `Clause ${id}`,
    body_text: 'Body.',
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

const makeClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })

describe('patchClauseInCaches', () => {
  const approvedAt = '2026-11-01T10:00:00Z'

  it('patches that id in the library list and the single-clause entry, and leaves the other rows alone', () => {
    const client = makeClient()
    const a = clause('a')
    const b = clause('b')
    client.setQueryData(clauseKeys.library, { clauses: [a, b], total: 2 })
    client.setQueryData(clauseKeys.one('a'), a)

    patchClauseInCaches(client, 'a', { approved_at: approvedAt })

    const lib = client.getQueryData<{ clauses: Clause[]; total: number }>(clauseKeys.library)
    expect(lib?.clauses[0]).toMatchObject({ id: 'a', approved_at: approvedAt, name: 'Clause a' })
    expect(lib?.clauses[1]).toBe(b)
    expect(lib?.total).toBe(2)
    expect(client.getQueryData<Clause>(clauseKeys.one('a'))?.approved_at).toBe(approvedAt)
  })

  it('also patches the cached server-search results', () => {
    const client = makeClient()
    const a = clause('a')
    client.setQueryData(clauseKeys.search('indemn'), { clauses: [a], total: 1 })
    client.setQueryData(clauseKeys.search('other'), { clauses: [clause('z')], total: 1 })

    patchClauseInCaches(client, 'a', { approved_at: approvedAt })

    expect(client.getQueryData<{ clauses: Clause[] }>(clauseKeys.search('indemn'))?.clauses[0].approved_at).toBe(approvedAt)
    expect(client.getQueryData<{ clauses: Clause[] }>(clauseKeys.search('other'))?.clauses[0].approved_at).toBeNull()
  })

  it('also patches a capped library\'s filter reads, with and without a search', () => {
    const client = makeClient()
    const a = clause('a')
    const filterKey = clauseKeys.search('', { jurisdiction: 'DE' })
    const bothKey = clauseKeys.search('frankfurt', { jurisdiction: 'DE', tag: 'nda' })
    client.setQueryData(filterKey, { clauses: [a], total: 1 })
    client.setQueryData(bothKey, { clauses: [a], total: 1 })

    patchClauseInCaches(client, 'a', { approved_at: approvedAt })

    expect(client.getQueryData<{ clauses: Clause[] }>(filterKey)?.clauses[0].approved_at).toBe(approvedAt)
    expect(client.getQueryData<{ clauses: Clause[] }>(bothKey)?.clauses[0].approved_at).toBe(approvedAt)
  })

  it('can clear a field (revoke sets approved_at back to null)', () => {
    const client = makeClient()
    client.setQueryData(clauseKeys.library, { clauses: [clause('a', { approved_at: approvedAt, approved_by: 'u-9' })], total: 1 })
    patchClauseInCaches(client, 'a', { approved_at: null, approved_by: null })
    expect(client.getQueryData<{ clauses: Clause[] }>(clauseKeys.library)?.clauses[0]).toMatchObject({ approved_at: null, approved_by: null })
  })

  it('creates no cache entry that was not there, and leaves a list without that id untouched', () => {
    const client = makeClient()
    const list = { clauses: [clause('b')], total: 1 }
    client.setQueryData(clauseKeys.library, list)

    patchClauseInCaches(client, 'a', { approved_at: approvedAt })

    expect(client.getQueryData(clauseKeys.library)).toBe(list)
    expect(client.getQueryData(clauseKeys.one('a'))).toBeUndefined()
    expect(client.getQueryCache().find({ queryKey: clauseKeys.one('a') })).toBeUndefined()
  })
})
