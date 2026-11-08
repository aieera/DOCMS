// Shared by the Clauses page tests. Not a test file (the `-` prefix keeps it out of the route tree
// and the name keeps it out of the test glob). Each test file carries the same three `vi.mock`s
// (router, `@/api/clauses`, `@/lib/notify`), so this module and the route read the mocks.
import { vi } from 'vitest'
import type { ComponentType } from 'react'
import { act, screen } from '@testing-library/react'
import type { AnyRouter } from '@tanstack/react-router'

import { getClause, getClauseVariations, listClauses, type Clause } from '@/api/clauses'
import { useAuthStore } from '@/store/authStore'
import { inMode, type AxeMode } from '@/test/axe'
import { Route } from '../_authenticated/clauses/index'
import { renderRouteAt } from './-renderRoute'

export const INDEMNITY = '11111111-1111-4111-8111-111111111111'
export const LIABILITY = '22222222-2222-4222-8222-222222222222'
export const GOVERNING = '33333333-3333-4333-8333-333333333333'
export const SECRECY = '44444444-4444-4444-8444-444444444444'
export const ELSEWHERE = '55555555-5555-4555-8555-555555555555'

export const clause = (o: Partial<Clause>): Clause => ({
  id: INDEMNITY, name: 'Indemnification — mutual', body_text: 'Each party shall indemnify…', jurisdiction: 'EU',
  tags: ['indemnification'], version: 1, created_by: 'u-1',
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...o,
})

const APPROVED = '2026-10-02T00:00:00Z'

/** Four clauses: two US-CA, one EU, one without a jurisdiction; two approved. */
export const library = (): Clause[] => [
  clause({ id: INDEMNITY, jurisdiction: 'US-CA', tags: ['indemnification', '2024'], approved_at: APPROVED, version: 2 }),
  clause({ id: LIABILITY, name: 'Limitation of liability', jurisdiction: 'US-CA', tags: ['liability'], body_text: 'Liability is capped.' }),
  clause({ id: GOVERNING, name: 'Governing law', jurisdiction: 'EU', approved_at: APPROVED, body_text: 'The law of the seat applies.' }),
  clause({ id: SECRECY, name: 'Confidentiality', jurisdiction: '', tags: [], body_text: 'Keep it secret.' }),
]

/** Sets the signed-in role; `undefined` signs out. */
export function signInAs(role: 'owner' | 'admin' | 'member' | undefined) {
  useAuthStore.setState({ user: (role ? { id: 'u-1', role } : null) as never })
}

/** An axios error as `httpStatus` reads it. */
export const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

/** The library the next read answers with, a clause read that finds nothing, a usage read that finds nothing. */
export function serve(clauses: Clause[] = library(), total = clauses.length) {
  vi.mocked(listClauses).mockReset().mockResolvedValue({ clauses, total })
  vi.mocked(getClause).mockReset().mockRejectedValue(httpError(404))
  vi.mocked(getClauseVariations).mockReset().mockResolvedValue({ variations: [], total_documents: 0 })
}

const routeOptions = (Route as unknown as {
  options: Parameters<typeof renderRouteAt>[0]['routeOptions'] & { staticData?: Record<string, unknown> }
}).options

export const routeStaticData = routeOptions.staticData

/** The page on a real memory router at `path` (`/clauses?…`), with its first reads settled. */
export async function renderClauses(path = '/clauses', mode?: AxeMode) {
  const Page = routeOptions.component as ComponentType
  const router = await renderRouteAt({
    routePath: '/clauses',
    routeOptions: mode ? { ...routeOptions, component: () => inMode(<Page />, mode) } : routeOptions,
    path,
  })
  await act(async () => { await Promise.resolve() })
  return router
}

export const urlOf = (router: AnyRouter) => router.state.location.search as Record<string, unknown>

const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-clause-id]'))

/** The clause rows in list order, by name. */
export const rowNames = () => rows().map((row) => row.textContent)

export const rowOf = (name: string) => {
  const row = rows().find((r) => r.textContent === name)
  if (!row) throw new Error(`no row named ${name}`)
  return row
}

export const detailHeading = (name: string) => screen.findByRole('heading', { level: 2, name })

/** A sentence that went through `isolate()`, without its U+2068/U+2069 marks. */
export const bare = (text: string) => text.replace(/[\u2068\u2069]/g, '')
