// useReportsOverview (SP5 Task 13): the Overview's data, composed from the dashboard's facet query
// and the workspaces list. Counts are proto int64 strings on the wire, and each source reports its
// own loading and failure. A library with nothing in it is in useReportsOverview.empty.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'

import { getWorkspaces } from '@/api/workspaces'
import { useDashboardMetrics } from '@/components/dashboard/useDashboardMetrics'
import { monthPoints } from './overviewFixtures'
import { metrics, setup, settled, slice, ws } from './overviewHookHelpers'

vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))
vi.mock('@/components/dashboard/useDashboardMetrics', () => ({ useDashboardMetrics: vi.fn() }))

beforeEach(() => {
  vi.mocked(useDashboardMetrics).mockReturnValue(metrics())
  vi.mocked(getWorkspaces).mockResolvedValue([])
})
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(getWorkspaces).mockReset()
  vi.mocked(useDashboardMetrics).mockReset()
})

describe('the workspaces read', () => {
  it('is silent: the cards report a failure themselves, and the Custom tab has no use for the list', async () => {
    const r = setup()
    await settled(r)
    expect(getWorkspaces).toHaveBeenCalledWith({ suppressErrorToast: true })
  })
})

describe('kpis', () => {
  it('sums the workspaces\' document counts, which arrive as strings', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '4' }), ws('b', { document_count: '12' })])
    const r = setup()
    await settled(r)
    expect(r.result.current.kpis.documents).toBe(16)
    expect(r.result.current.kpis.workspaces).toBe(2)
  })

  it('makes documents undefined, not NaN or a partial sum, when one count is not a number', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '4' }), ws('b', { document_count: 'lots' })])
    const r = setup()
    await settled(r)
    expect(r.result.current.kpis.documents).toBeUndefined()
    expect(r.result.current.kpis.workspaces).toBe(2)
  })

  it('splits shared from private by shared_with_count after Number()', async () => {
    vi.mocked(getWorkspaces).mockResolvedValue([
      ws('a', { shared_with_count: '2' }),
      ws('b', { shared_with_count: 1 }),
      ws('c', { shared_with_count: '0' }),
      ws('d', { shared_with_count: 0 }),
      ws('e'), // not sent: private
    ])
    const r = setup()
    await settled(r)
    expect(r.result.current.kpis).toMatchObject({ workspaces: 5, shared: 2, private: 3 })
  })

  it('reads drafts and documents in review from every spelling of the state', () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({
      lifecycle: [
        slice('draft', 3),
        slice('LIFECYCLE_STATE_DRAFT', 4),
        slice('in_review', 5),
        slice('LIFECYCLE_STATE_IN_REVIEW', 1),
        slice('active', 20),
        slice('quarantined', 2),
      ],
    }))
    const r = setup()
    expect(r.result.current.kpis).toMatchObject({ drafts: 7, inReview: 6 })
    expect(r.result.current.lifecycleTotal).toBe(35)
  })

  it('has no draft or review figure while the facets load, fail or are unavailable', () => {
    for (const state of [{ isLoading: true }, { isError: true }, { isUnavailable: true }]) {
      vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ lifecycle: [slice('draft', 3)], ...state }))
      const r = setup()
      expect(r.result.current.kpis.drafts).toBeUndefined()
      expect(r.result.current.kpis.inReview).toBeUndefined()
    }
  })

  it('has no workspace figures until the workspaces arrive, and none after they fail', async () => {
    const r = setup()
    expect(r.result.current.kpis).toMatchObject({
      documents: undefined, workspaces: undefined, shared: undefined, private: undefined,
    })
    expect(r.result.current.workspaces).toEqual([])
    await settled(r)
    expect(r.result.current.kpis.documents).toBe(0)

    vi.mocked(getWorkspaces).mockRejectedValue(new Error('boom'))
    const failed = setup()
    await waitFor(() => expect(failed.result.current.error.workspaces).toBe(true))
    expect(failed.result.current.kpis.documents).toBeUndefined()
    expect(failed.result.current.kpis.workspaces).toBeUndefined()
  })
})

describe('totals', () => {
  it('derives the contributors total as the larger of the lifecycle total and the contributors\' own sum', () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({
      lifecycle: [slice('draft', 30), slice('active', 70)],
      contributors: [slice('a', 10), slice('b', 5)],
    }))
    expect(setup().result.current.contributorsTotal).toBe(100)

    // Documents indexed without a lifecycle state: the contributors can add up to more.
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({
      lifecycle: [slice('draft', 3)],
      contributors: [slice('a', 10), slice('b', 5)],
    }))
    expect(setup().result.current.contributorsTotal).toBe(15)
  })

  it('passes the file-type slices and their total through', () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ fileTypes: [slice('application/pdf', 8)], fileTypesTotal: 9 }))
    const o = setup().result.current
    expect(o.fileTypes).toHaveLength(1)
    expect(o.fileTypesTotal).toBe(9)
  })
})

describe('range', () => {
  const twelve = monthPoints('2026-10', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-15T12:00:00Z') })
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ activity: twelve }))
  })

  it.each([['12m', 12], ['6m', 6], ['ytd', 10]] as const)('slices the activity for %s to %i months', (range, n) => {
    const o = setup(range).result.current
    expect(o.range).toBe(range)
    expect(o.activity).toHaveLength(n)
    expect(o.activity[o.activity.length - 1]).toEqual(twelve[11])
  })

  it('does not change what the KPIs and breakdowns describe: the present, whatever the range', () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ activity: twelve, lifecycle: [slice('draft', 5)] }))
    expect(setup('6m').result.current.kpis.drafts).toBe(5)
    expect(setup('ytd').result.current.lifecycleTotal).toBe(5)
  })
})

describe('sources', () => {
  it('reports loading, failure and unavailability per source', async () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ isLoading: true }))
    const r = setup()
    expect(r.result.current.loading).toEqual({ facets: true, workspaces: true })
    await settled(r)
    expect(r.result.current.loading).toEqual({ facets: true, workspaces: false })

    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ isError: true }))
    // With documents in the library, a failed search is a failure (an empty library is not one).
    vi.mocked(getWorkspaces).mockResolvedValue([ws('a', { document_count: '3' })])
    const facetsDown = setup()
    await settled(facetsDown)
    expect(facetsDown.result.current.error).toEqual({ facets: true, workspaces: false })
    expect(facetsDown.result.current.unavailable).toBe(false)
    expect(facetsDown.result.current.kpis.documents).toBe(3)

    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ isUnavailable: true }))
    const stripped = setup()
    await settled(stripped)
    expect(stripped.result.current.unavailable).toBe(true)
    expect(stripped.result.current.error).toEqual({ facets: false, workspaces: false })
  })

  it('reads a stale list whose refetch failed as failed: no figures, the stale rows still there', async () => {
    const rows = [ws('a', { document_count: '9' }), ws('b', { document_count: '1' })]
    vi.mocked(getWorkspaces).mockRejectedValue(new Error('boom'))
    // Older than the 60 s the hook treats as fresh, so mounting refetches, and the refetch fails.
    const r = setup('12m', (c: QueryClient) => c.setQueryData(['workspaces'], rows, { updatedAt: Date.now() - 120_000 }))
    expect(r.result.current.kpis.documents).toBe(10)
    await waitFor(() => expect(r.result.current.error.workspaces).toBe(true))
    const o = r.result.current
    expect(o.kpis).toMatchObject({ documents: undefined, workspaces: undefined, shared: undefined, private: undefined })
    expect(o.workspaces).toEqual(rows)
    expect(o.loading.workspaces).toBe(false)
  })

  it('keeps the facet figures when the workspaces fail', async () => {
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ lifecycle: [slice('draft', 3)], contributors: [slice('a', 3)] }))
    vi.mocked(getWorkspaces).mockRejectedValue(new Error('boom'))
    const r = setup()
    await waitFor(() => expect(r.result.current.error.workspaces).toBe(true))
    expect(r.result.current.error.facets).toBe(false)
    expect(r.result.current.kpis).toMatchObject({ drafts: 3, documents: undefined })
    expect(r.result.current.contributors).toHaveLength(1)
  })

  it('refetches each source on its own', async () => {
    const refetch = vi.fn()
    vi.mocked(useDashboardMetrics).mockReturnValue(metrics({ refetch }))
    const r = setup()
    await settled(r)
    expect(vi.mocked(getWorkspaces)).toHaveBeenCalledTimes(1)

    r.result.current.refetchFacets()
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(getWorkspaces)).toHaveBeenCalledTimes(1)

    r.result.current.refetchWorkspaces()
    await waitFor(() => expect(vi.mocked(getWorkspaces)).toHaveBeenCalledTimes(2))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('shares the workspaces query with the rest of the app (key ["workspaces"])', () => {
    // Cached for 60 s: no request, and the figure is there on the first render.
    const r = setup('12m', (c: QueryClient) => c.setQueryData(['workspaces'], [ws('a', { document_count: '9' })]))
    expect(r.result.current.kpis.documents).toBe(9)
    expect(vi.mocked(getWorkspaces)).not.toHaveBeenCalled()
  })
})
