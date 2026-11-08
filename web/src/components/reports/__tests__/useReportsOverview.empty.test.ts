// useReportsOverview on a library with nothing in it (SP5 Task 13, Review Focus 3): a brand-new
// tenant reads zeros, not unknowns, and no NaN or division by zero reaches a highlight or the CSV.
// On the real server a tenant that has never indexed a document does not get an empty /search
// answer, it gets a 500 (its index does not exist until the first document is indexed), so the
// brand-new cases run the real facet hook over a search that fails.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'

import { toCSV } from '@/api/analytics'
import { search } from '@/api/search'
import { getWorkspaces } from '@/api/workspaces'
import { useDashboardMetrics } from '@/components/dashboard/useDashboardMetrics'
import { buildOverviewCsv } from '../overviewCsv'
import { NOW, monthPoints } from './overviewFixtures'
import { highlightsOf, metrics, setup, settled, ws } from './overviewHookHelpers'

vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))
vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@/components/dashboard/useDashboardMetrics', () => ({ useDashboardMetrics: vi.fn() }))

const NO_NAN = /NaN|undefined|Infinity/
/** The 500 the search service answers while the tenant's index does not exist. */
const searchDown = () => Object.assign(new Error('Request failed with status code 500'), { response: { status: 500 } })

/** Runs the real `useDashboardMetrics` (its query goes to the mocked `search`) in place of the stand-in. */
async function useRealFacets() {
  const real = await vi.importActual<typeof import('@/components/dashboard/useDashboardMetrics')>(
    '@/components/dashboard/useDashboardMetrics',
  )
  vi.mocked(useDashboardMetrics).mockImplementation(real.useDashboardMetrics)
}

/** Both sources have answered (the search with an error or not). */
const bothSettled = (r: ReturnType<typeof setup>) =>
  waitFor(() => {
    expect(r.result.current.loading.facets).toBe(false)
    expect(r.result.current.loading.workspaces).toBe(false)
  })

beforeEach(() => {
  vi.mocked(useDashboardMetrics).mockReturnValue(metrics())
  vi.mocked(getWorkspaces).mockResolvedValue([])
})
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(getWorkspaces).mockReset()
  vi.mocked(search).mockReset()
  vi.mocked(useDashboardMetrics).mockReset()
})

describe('a brand-new tenant whose search fails because its index does not exist yet', () => {
  beforeEach(async () => {
    await useRealFacets()
    vi.mocked(search).mockRejectedValue(searchDown())
    // Provisioning creates the default workspace, with no documents (an int64: "0").
    vi.mocked(getWorkspaces).mockResolvedValue([ws('default', { name: 'Default', document_count: '0', shared_with_count: '0' })])
  })

  it('reads zeros, and the failed search is not an error', async () => {
    const r = setup()
    await bothSettled(r)
    const o = r.result.current
    expect(o.kpis).toEqual({ documents: 0, workspaces: 1, shared: 0, private: 1, drafts: 0, inReview: 0 })
    expect(o.error).toEqual({ facets: false, workspaces: false })
    expect(o.unavailable).toBe(false)
    expect(o.lifecycle).toEqual([])
    expect(o.activity).toEqual([])
    expect(o.lifecycleTotal).toBe(0)
    expect(o.contributorsTotal).toBe(0)
  })

  it('gives no highlight (nothing to say yet) and a CSV of zeros, with no NaN and no division by zero', async () => {
    const r = setup()
    await bothSettled(r)
    expect(highlightsOf(r.result.current)).toEqual([])
    const csv = toCSV(buildOverviewCsv(r.result.current))
    expect(csv.split('\r\n')).toEqual([
      'section,label,value',
      'kpi,documents,0',
      'kpi,workspaces,1',
      'kpi,drafts,0',
      'kpi,awaiting_approval,0',
      'workspace,Default,0',
    ])
    expect(csv).not.toMatch(NO_NAN)
  })
})

describe('a search that fails when there are documents', () => {
  beforeEach(async () => {
    await useRealFacets()
    vi.mocked(search).mockRejectedValue(searchDown())
  })

  it('stays a failure: the facet figures are unknown, the workspace figures stand', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '5' })])
    const r = setup()
    await bothSettled(r)
    const o = r.result.current
    expect(o.error).toEqual({ facets: true, workspaces: false })
    expect(o.kpis).toMatchObject({ documents: 5, workspaces: 1, drafts: undefined, inReview: undefined })
    // ...and the CSV leaves the facet rows out, and says so, rather than writing a zero.
    const rows = buildOverviewCsv(o).rows
    expect(rows.filter((row) => row[0] !== 'note').map((row) => row[1])).toEqual(['documents', 'workspaces', 'ws-a'])
    expect(rows.filter((row) => row[0] === 'note').map((row) => row[1]))
      .toEqual(['drafts', 'awaiting_approval', 'documents_added', 'file_type', 'contributor'])
  })

  it('stays a failure when the workspace list is not known: nothing says the library is empty', async () => {
    vi.mocked(getWorkspaces).mockRejectedValue(new Error('boom'))
    const r = setup()
    await bothSettled(r)
    expect(r.result.current.error).toEqual({ facets: true, workspaces: true })
    expect(r.result.current.kpis).toEqual({})
  })

  it('stays a failure when a workspace count is not a number', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '0' }), ws('b', { document_count: 'lots' })])
    const r = setup()
    await bothSettled(r)
    expect(r.result.current.error.facets).toBe(true)
  })

  it('stays a failure when the only list it has is a stale one whose refetch failed', async () => {
    vi.mocked(getWorkspaces).mockRejectedValue(new Error('boom'))
    const r = setup('12m', (c: QueryClient) =>
      c.setQueryData(['workspaces'], [ws('a', { document_count: '0' })], { updatedAt: Date.now() - 120_000 }))
    await bothSettled(r)
    expect(r.result.current.error).toEqual({ facets: true, workspaces: true })
  })
})

describe('a search that answers with nothing', () => {
  it('is zeros as well: the index exists but holds no document', async () => {
    const r = setup()
    await settled(r)
    const o = r.result.current
    expect(o.kpis).toEqual({ documents: 0, workspaces: 0, shared: 0, private: 0, drafts: 0, inReview: 0 })
    expect(o.error).toEqual({ facets: false, workspaces: false })
    expect(o.unavailable).toBe(false)
    expect(highlightsOf(o)).toEqual([])
    expect(toCSV(buildOverviewCsv(o))).not.toMatch(NO_NAN)
  })
})

describe('a library of one document (Review Focus 3)', () => {
  it('reads one document without a NaN or an infinite share anywhere', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({
      activity: monthPoints('2026-10', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
      lifecycle: [{ key: 'draft', label: 'Draft', value: 1, share: 1 }],
      fileTypes: [{ key: 'application/pdf', label: 'PDF', value: 1, share: 1 }],
      fileTypesTotal: 1,
      contributors: [{ key: 'amal', label: 'amal', value: 1, share: 1 }],
    }))
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '1' })])
    const r = setup()
    await settled(r)
    const o = r.result.current
    expect(o.kpis).toEqual({ documents: 1, workspaces: 1, shared: 0, private: 1, drafts: 1, inReview: 0 })
    expect(o.contributorsTotal).toBe(1)

    const list = highlightsOf(o)
    // The timing and lifecycle rows speak; concentration needs two workspaces.
    expect(list.map((h) => h.titleKey)).toEqual(['reports.hl.timing_busiest', 'reports.hl.lifecycle_all_draft'])
    expect(JSON.stringify(list.map((h) => h.values))).not.toMatch(/NaN|null|Infinity|undefined/)
    expect(toCSV(buildOverviewCsv(o))).not.toMatch(NO_NAN)
  })
})
