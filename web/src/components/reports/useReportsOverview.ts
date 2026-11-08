import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { getWorkspaces } from '@/api/workspaces'
import { sumDocumentCounts, type Point, type Slice } from '@/components/dashboard/metrics'
import { useDashboardMetrics } from '@/components/dashboard/useDashboardMetrics'
import { normalizeLifecycleState } from '@/lib/lifecycle'
import type { Workspace } from '@/types/api'
import { sliceRange, type ReportRange } from './reportsRange'

/**
 * The figures of the Reports Overview. A figure that is `undefined` is not known (its source is
 * loading, failed, or was stripped), never a quiet 0: a brand-new tenant is zeros.
 */
export type ReportsOverview = {
  range: ReportRange
  /** The 12-month activity series cut to the range. */
  activity: Point[]
  lifecycle: Slice[]
  /** The documents the lifecycle facet accounts for: every document with a state. */
  lifecycleTotal: number
  fileTypes: Slice[]
  fileTypesTotal: number
  contributors: Slice[]
  /** `max(lifecycleTotal, sum of the contributors)`: the author facet is cut to the top buckets. */
  contributorsTotal: number
  workspaces: Workspace[]
  kpis: {
    /** Postgres-authoritative: the workspaces' document counts summed. */
    documents?: number
    workspaces?: number
    /** Workspaces somebody besides the creator can reach (`shared_with_count > 0`). */
    shared?: number
    private?: number
    /** Documents in each lifecycle state, from the search index (it can lag ingestion). */
    drafts?: number
    inReview?: number
  }
  loading: { facets: boolean; workspaces: boolean }
  error: { facets: boolean; workspaces: boolean }
  /** The search service stripped the facets (above a million documents): unavailable, not empty. */
  unavailable: boolean
  refetchFacets(): void
  refetchWorkspaces(): void
}

// The cards report a failed list themselves, and the Custom tab has no use for it (PF-17).
const SILENT = { suppressErrorToast: true }
const NO_WORKSPACES: Workspace[] = []
const NO_SLICES: Slice[] = []
const NO_POINTS: Point[] = []
const sum = (slices: Slice[]) => slices.reduce((n, s) => n + s.value, 0)

/** The documents in one lifecycle state, across its wire spellings (`draft`, `LIFECYCLE_STATE_DRAFT`). */
function inState(slices: Slice[], state: 'draft' | 'in_review'): number {
  return sum(slices.filter((s) => normalizeLifecycleState(s.key) === state))
}

/**
 * Everything the Overview shows, from two sources: the dashboard's facet query (same key, so its
 * cache is reused) and the workspaces list (same key as the explorer and the dashboard's KPI strip).
 * Each reports its own loading and failure, so one source being out leaves the other's cards usable.
 * The range cuts the activity series only; the KPIs, lifecycle and breakdowns describe the present.
 */
export function useReportsOverview(range: ReportRange): ReportsOverview {
  const metrics = useDashboardMetrics()
  const workspaces = useQuery({ queryKey: ['workspaces'], queryFn: () => getWorkspaces(SILENT), staleTime: 60_000 })

  const list = workspaces.isSuccess ? workspaces.data : undefined
  // A tenant that has never indexed a document gets a 500 from /search, not an empty answer: the
  // tenant's OpenSearch index is created by the first document indexed, and a search before that
  // fails (index_not_found, a 404 the search service returns as a 500). The workspace list (Postgres)
  // is the authority on whether there are documents: when it succeeded and holds none, the library
  // is known to be empty, and the failed facet query has nothing to say, so it is not an error. Its
  // lifecycle, months and breakdowns read as empty and the figures as 0, not unknown. With documents
  // present (or the list unknown) a facet failure stays a failure.
  const libraryEmpty = sumDocumentCounts(list) === 0
  const facetsFailed = metrics.isError && !libraryEmpty
  const facetsEmpty = metrics.isError && libraryEmpty
  const lifecycle = facetsEmpty ? NO_SLICES : metrics.lifecycle
  const contributors = facetsEmpty ? NO_SLICES : metrics.contributors
  const series = facetsEmpty ? NO_POINTS : metrics.activity
  const activity = useMemo(() => sliceRange(series, range), [series, range])

  const lifecycleTotal = useMemo(() => sum(lifecycle), [lifecycle])
  const contributorsTotal = Math.max(lifecycleTotal, sum(contributors))

  // Documents that carry a state are in the lifecycle facet; with the facet loading, failed or
  // stripped there is nothing to count, which is unknown, not 0. A tenant with no documents has a
  // facet that came back empty (or no index yet, above): that is 0.
  const facetsReady = !metrics.isLoading && !facetsFailed && !metrics.isUnavailable
  const kpis = useMemo<ReportsOverview['kpis']>(() => {
    // `shared_with_count` is an int64, a string on the wire; Number() before comparing.
    const shared = list?.filter((w) => Number(w.shared_with_count) > 0).length
    return {
      documents: sumDocumentCounts(list),
      workspaces: list?.length,
      shared,
      private: list && shared !== undefined ? list.length - shared : undefined,
      drafts: facetsReady ? inState(lifecycle, 'draft') : undefined,
      inReview: facetsReady ? inState(lifecycle, 'in_review') : undefined,
    }
  }, [list, lifecycle, facetsReady])

  return {
    range,
    activity,
    lifecycle,
    lifecycleTotal,
    fileTypes: facetsEmpty ? NO_SLICES : metrics.fileTypes,
    fileTypesTotal: facetsEmpty ? 0 : metrics.fileTypesTotal,
    contributors,
    contributorsTotal,
    workspaces: workspaces.data ?? NO_WORKSPACES,
    kpis,
    loading: { facets: metrics.isLoading, workspaces: workspaces.isPending },
    error: { facets: facetsFailed, workspaces: workspaces.isError },
    unavailable: metrics.isUnavailable,
    refetchFacets: () => metrics.refetch(),
    refetchWorkspaces: () => { void workspaces.refetch() },
  }
}
