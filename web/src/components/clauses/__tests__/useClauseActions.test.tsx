// What a change does to reads that are not the page's own.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  approveClause: vi.fn(),
  revokeClauseApproval: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import { approveClause, revokeClauseApproval, type ClauseMatch } from '@/api/clauses'
import { useClauseActions } from '../useClauseActions'
import { clause, makeClient } from './useClauseLibrary.harness'

const MATCHES = ['clause-matches', 'doc-1']
const match = { clause_id: 'c-1', approved: true } as ClauseMatch

function setup() {
  const client = makeClient()
  client.setQueryData(MATCHES, [match])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useClauseActions({ clearSelection: async () => {}, onDeleted: () => {} }), { wrapper })
  return { client, result }
}

const invalidated = (client: ReturnType<typeof makeClient>) => client.getQueryState(MATCHES)?.isInvalidated

beforeEach(() => {
  vi.mocked(approveClause).mockReset().mockResolvedValue(undefined)
  vi.mocked(revokeClauseApproval).mockReset().mockResolvedValue(undefined)
})

describe('useClauseActions: the document viewer\'s cached matches', () => {
  it('goes stale on an approval, so the viewer does not keep the old badge for a minute', async () => {
    const { client, result } = setup()
    await act(async () => { await result.current.approve.mutateAsync('c-1') })
    expect(invalidated(client)).toBe(true)
  })

  it('goes stale on a revoke', async () => {
    const { client, result } = setup()
    await act(async () => { await result.current.revoke.mutateAsync('c-1') })
    expect(invalidated(client)).toBe(true)
  })

  it('goes stale on an edit that clears the approval (DEF-04)', async () => {
    const { client, result } = setup()
    await act(async () => { result.current.applyEdit(clause('c-1'), clause('c-1', { body_text: 'New wording.' })) })
    expect(invalidated(client)).toBe(true)
  })
})
