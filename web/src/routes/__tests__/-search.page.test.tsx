// The search results page: a result per document, keyed by the document id, with enough secondary
// text (workspace › folder, last modified) to tell two documents with the same title apart
// (QA 2026-11-04 #13). The data layer is mocked at the module boundary; the router Link is a plain
// anchor and the route renders through its own `component`.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'

import { formatDate } from '@/lib/formatters'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import type { SearchHit, SearchResult } from '@/types/api'

let routeSearch: Record<string, unknown> = {}
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a
      href={(to ?? '')
        .replace('$workspaceId', params?.workspaceId ?? '')
        .replace('$documentId', params?.documentId ?? '')}
      {...rest}
    >
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => routeSearch }),
}))
vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@/api/documents', () => ({ getVersions: vi.fn() }))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn(), getFolder: vi.fn() }))

import { search } from '@/api/search'
import { getFolder, getWorkspaces } from '@/api/workspaces'
import { Route } from '../_authenticated/search'

const Page = (Route as unknown as { component: () => React.ReactNode }).component

const hit = (id: string, over: Partial<SearchHit> = {}): SearchHit =>
  ({
    document_id: id,
    title: 'Master services agreement.pdf',
    lifecycle_state: 'active',
    workspace_id: 'ws-1',
    folder_id: 'fo-a',
    tags: [],
    created_by_name: 'Ada',
    size_bytes: 2048,
    mime_type: 'application/pdf',
    created_at: '2026-01-05T10:00:00Z',
    updated_at: '2026-10-20T09:30:00Z',
    version_count: 1,
    ...over,
  }) as SearchHit

const result = (hits: SearchHit[]): SearchResult => ({
  results: hits,
  facets: {},
  total_count: hits.length,
  latency_ms: 4,
  search_mode: 'hybrid',
})

beforeEach(() => {
  vi.clearAllMocks()
  routeSearch = { q: 'master services' }
  vi.mocked(getWorkspaces).mockResolvedValue([{ id: 'ws-1', name: 'Contracts' }] as never)
  vi.mocked(getFolder).mockImplementation(
    async (id: string) => ({ id, name: id === 'fo-a' ? 'Vendor A' : 'Vendor B' }) as never,
  )
})

describe('search results page: two documents with the same title', () => {
  beforeEach(() => {
    vi.mocked(search).mockResolvedValue(
      result([
        hit('d1', { folder_id: 'fo-a', updated_at: '2026-10-20T09:30:00Z' }),
        hit('d2', { folder_id: 'fo-b', updated_at: '2026-03-02T09:30:00Z' }),
      ]),
    )
  })

  it('lists both, each linking to its own document', async () => {
    renderWithProviders(<Page />)
    const first = await screen.findByTestId('search-hit-d1')
    const second = await screen.findByTestId('search-hit-d2')
    expect(first).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')
    expect(second).toHaveAttribute('href', '/workspaces/ws-1/documents/d2')
    expect(screen.getByText('2 results in 4ms')).toBeInTheDocument()
  })

  it('tells them apart: each shows its own folder and its own modified date', async () => {
    renderWithProviders(<Page />)
    const first = await screen.findByTestId('search-hit-d1')
    const second = await screen.findByTestId('search-hit-d2')

    await waitFor(() => expect(within(first).getByTestId('search-hit-meta')).toHaveTextContent('Vendor A'))
    await waitFor(() => expect(within(second).getByTestId('search-hit-meta')).toHaveTextContent('Vendor B'))
    expect(within(first).getByTestId('search-hit-meta')).toHaveTextContent('Contracts')
    expect(within(first).getByTestId('search-hit-meta')).toHaveTextContent(`Modified ${formatDate('2026-10-20T09:30:00Z')}`)
    expect(within(second).getByTestId('search-hit-meta')).toHaveTextContent(`Modified ${formatDate('2026-03-02T09:30:00Z')}`)
  })

  it('looks each folder up once, however many hits share it', async () => {
    vi.mocked(search).mockResolvedValue(
      result([hit('d1'), hit('d2'), hit('d3', { folder_id: 'fo-b' })]),
    )
    renderWithProviders(<Page />)
    await screen.findByTestId('search-hit-d3')
    await waitFor(() => expect(getFolder).toHaveBeenCalledTimes(2))
    expect(vi.mocked(getFolder).mock.calls.map(([id]) => id).sort()).toEqual(['fo-a', 'fo-b'])
  })

  it('a hit with no folder id still shows its workspace and date', async () => {
    vi.mocked(search).mockResolvedValue(result([hit('d1', { folder_id: undefined })]))
    renderWithProviders(<Page />)
    const card = await screen.findByTestId('search-hit-d1')
    await waitFor(() => expect(within(card).getByTestId('search-hit-meta')).toHaveTextContent('Contracts'))
    expect(getFolder).not.toHaveBeenCalled()
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = renderWithProviders(inMode(<Page />, mode))
    const first = await screen.findByTestId('search-hit-d1')
    await waitFor(() => expect(within(first).getByTestId('search-hit-meta')).toHaveTextContent('Vendor A'))
    await expectNoAxeViolations(container)
  })
})
