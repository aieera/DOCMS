// Shared by the ClauseDialogs test files (not a test itself: vitest only runs *.test.*).
//
// It registers the two module mocks (the clause API and `notify`), so a test file must import it
// BEFORE '../ClauseDialogs': the mocks have to be in place when the dialogs import those modules.
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'

import type { Clause } from '@/api/clauses'

vi.mock('@/api/clauses', () => ({ createClause: vi.fn(), patchClause: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { createClause, patchClause } from '@/api/clauses'
import { notify } from '@/lib/notify'

/** Every call passes this: the dialog reports a failure itself, once, so the client's toast stays quiet. */
export const QUIET = { suppressErrorToast: true }

/** isolate() wraps a name in U+2068 / U+2069; the words around it are what a reader sees. */
export const plain = (s: string | null) => (s ?? '').replace(/[\u2068\u2069]/g, '')

export function resetClauseMocks() {
  vi.mocked(createClause).mockReset()
  vi.mocked(patchClause).mockReset()
  for (const fn of Object.values(notify)) vi.mocked(fn).mockReset()
}

export function clauseOf(over: Partial<Clause> = {}): Clause {
  return {
    id: 'c-1',
    name: 'Indemnity',
    body_text: 'Each party shall indemnify the other.',
    jurisdiction: 'US-CA',
    tags: ['indemnity', 'mutual'],
    version: 3,
    approved_at: null,
    approved_by: null,
    created_by: 'u-1',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

export function withClient(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>
}

/** A promise the test settles by hand, so a request can be "in flight" while the user clicks again. */
export function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
