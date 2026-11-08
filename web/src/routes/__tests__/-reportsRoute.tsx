// What the Reports page test files share: the route on a real router, signed in as a role, over a
// library the Overview has something to say about. The vi.mock blocks stay in each test file,
// because vitest hoists them per file; this module reads the mocks they set up.
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { screen, within } from '@testing-library/react'

import { listDatasets, listReports, runQuery } from '@/api/analytics'
import { search } from '@/api/search'
import { getWorkspaces } from '@/api/workspaces'
import { useAuthStore } from '@/store/authStore'
import type { User } from '@/types/api'
import { renderRouteAt, type RenderRouteAtOptions } from './-renderRoute'
import { Route } from '../_authenticated/reports'

const routeOptions = (Route as unknown as { options: RenderRouteAtOptions['routeOptions'] }).options

/** The page's clock: the tests' month series runs from November 2025 to October 2026. */
export const TODAY = new Date('2026-10-27T12:00:00Z')

export const DATASETS = [
  {
    name: 'documents',
    dimensions: ['document_class', 'doc_type', 'mime_type', 'region_pin', 'workspace_id', 'created_month'],
    measures: ['count', 'total_size_bytes'],
  },
  { name: 'tasks', dimensions: ['status', 'assignee_id', 'created_month'], measures: ['count'] },
]

export const RESULT = { columns: ['document_class', 'count'], rows: [['contract', 42], ['invoice', 17]] }

/** The facets `POST /search` answers with, as the search service sends them. */
export const FACET_RESPONSE = {
  results: [],
  total_count: 57,
  latency_ms: 5,
  facets: {
    created_at: [
      { value: '2026-03-01T00:00:00Z', count: 4 },
      { value: '2026-08-01T00:00:00Z', count: 9 },
      { value: '2026-10-01T00:00:00Z', count: 6 },
    ],
    lifecycle_state: [{ value: 'active', count: 30 }, { value: 'draft', count: 15 }, { value: 'in_review', count: 8 }],
    doc_type: [{ value: 'application/pdf', count: 32 }, { value: 'text/plain', count: 6 }],
    author: [{ value: 'Alice Admin', count: 25 }, { value: 'Bob Member', count: 17 }],
  },
}

/** Int64 counts as strings, as the gateway sends them. */
export const WORKSPACES = [
  { id: 'ws-1', name: 'Contracts', description: 'Executed agreements', document_count: '12', member_count: '3', shared_with_count: '2', created_at: '2026-10-01T09:00:00Z' },
  { id: 'ws-2', name: 'Finance', description: '', document_count: '30', member_count: '1', shared_with_count: '0', created_at: '2026-09-15T09:00:00Z' },
]

/** Every API the page reads answers, with nothing run yet. */
export function resetReportsApi() {
  vi.mocked(listDatasets).mockReset().mockResolvedValue(DATASETS)
  vi.mocked(listReports).mockReset().mockResolvedValue([])
  vi.mocked(runQuery).mockReset().mockResolvedValue(RESULT)
  vi.mocked(search).mockReset().mockResolvedValue(FACET_RESPONSE as never)
  vi.mocked(getWorkspaces).mockReset().mockResolvedValue(WORKSPACES as never)
}

export function signInAs(role: string) {
  useAuthStore.setState({ user: { id: 'u-1', email: 'u@x.test', display_name: 'U', mfa_enabled: false, role } as unknown as User })
}

/** The route at `path`, for `role`. `wrap` puts the page inside something (a mode, for axe). */
export function renderReports(path = '/reports', role = 'owner', wrap?: (page: ReactNode) => ReactNode) {
  signInAs(role)
  const Page = routeOptions.component
  return renderRouteAt({
    routePath: '/reports',
    routeOptions: wrap ? { ...routeOptions, component: () => wrap(<Page />) } : routeOptions,
    path,
  })
}

export const tab = (name: string) => screen.getByRole('tab', { name })

/** The months in the chart's data table. */
export const monthRows = () =>
  within(within(screen.getByRole('region', { name: 'Documents added' })).getByRole('table')).getAllByRole('row').length - 1
