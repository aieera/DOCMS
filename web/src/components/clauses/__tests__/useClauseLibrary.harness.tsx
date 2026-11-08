// Shared by the useClauseLibrary test files (not a test itself: vitest only runs *.test.*).
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { vi } from 'vitest'

import type { Clause } from '@/api/clauses'
import { useClauseLibrary, type ClauseScope } from '../useClauseLibrary'

/** The options every library read passes, so the client's own toast stays quiet. */
export const QUIET = { suppressErrorToast: true }

export function clause(id: string, over: Partial<Clause> = {}): Clause {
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

export const rows = (n: number, prefix = 'r') => Array.from({ length: n }, (_, i) => clause(`${prefix}-${i}`))

export function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } })
}

type Props = { q: string; scope?: ClauseScope }

export function setup(initialQ = '', initialScope?: ClauseScope) {
  const client = makeClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const initialProps: Props = { q: initialQ, scope: initialScope }
  const hook = renderHook(({ q, scope }: Props) => useClauseLibrary(q, scope), { wrapper, initialProps })
  return { client, ...hook }
}

// Fake timers run only when a test advances them, so the 250 ms debounce is exact: no real clock leaks in.
export const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

// The debounce fires inside one act scope, so React applies its state (and starts the request) when
// that scope ends; a second tick lets the mocked response land.
export const afterDebounce = async () => {
  await tick(300)
  await tick(10)
}
