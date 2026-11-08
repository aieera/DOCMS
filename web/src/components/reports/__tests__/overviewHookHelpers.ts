// Shared by the useReportsOverview tests: a dashboard-metrics stand-in, a workspace builder and a
// renderer with a fresh query client. The test files declare the vi.mock()s these rely on
// (`@/api/workspaces`, `@/components/dashboard/useDashboardMetrics`, `@/api/search`).
import { createElement, type ReactNode } from 'react'
import { expect, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import type { Slice } from '@/components/dashboard/metrics'
import type { DashboardMetrics } from '@/components/dashboard/useDashboardMetrics'
import { computeHighlights } from '../highlights'
import { useReportsOverview, type ReportsOverview } from '../useReportsOverview'
import { NOW, workspace } from './overviewFixtures'

export const slice = (key: string, value: number): Slice => ({ key, label: key, value, share: 0 })

/** A workspace; `over` can carry what the gateway sends (an int64 as a string). */
export const ws = (id: string, over: Record<string, unknown> = {}) =>
  workspace({ id, name: `ws-${id}`, ...over } as never)

/** What `useDashboardMetrics()` returns for a loaded, empty library; override the parts a test needs. */
export function metrics(over: Partial<DashboardMetrics> = {}): DashboardMetrics {
  return {
    activity: [],
    lifecycle: [],
    fileTypes: [],
    fileTypesTotal: 0,
    contributors: [],
    isLoading: false,
    isError: false,
    isUnavailable: false,
    refetch: vi.fn(),
    ...over,
  }
}

/** Renders the hook in a fresh query client (`seed` can put data in its cache first). */
export function setup(range: '12m' | '6m' | 'ytd' = '12m', seed?: (client: QueryClient) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(client)
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return renderHook(() => useReportsOverview(range), { wrapper })
}

/** Settles once the workspaces query has an answer, one way or the other. */
export const settled = (r: ReturnType<typeof setup>) =>
  waitFor(() => expect(r.result.current.loading.workspaces).toBe(false))

/** The highlights the Overview card would compute from an overview. */
export const highlightsOf = (o: ReportsOverview) =>
  computeHighlights({
    range: o.range,
    activity: o.activity,
    lifecycle: o.lifecycle.map((s) => ({ state: s.key, count: s.value })),
    workspaces: o.workspaces.map((w) => ({ name: w.name, documents: Number(w.document_count) })),
  }, NOW)
