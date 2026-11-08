import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { search } from '@/api/search'
import { getMimeTypeLabel, lifecycleStateLabel } from '@/lib/formatters'
import type { FacetBucket } from '@/types/api'
import { bucketTotal, monthSeries, toSlices, type Point, type Slice } from './metrics'

export const dashboardMetricsKey = ['dashboard', 'metrics'] as const

// One read-only call to the existing POST /search feeds four widgets.
// An empty query builds match_all server-side
// (search/internal/opensearch/query.go). `page_size` cannot be 0 — the
// service coerces <=0 to its default page size — so ask for the
// smallest legal page and ignore `results`.
const FACETS = ['created_at', 'lifecycle_state', 'doc_type', 'author'] as const

export interface DashboardMetrics {
  activity: Point[]
  lifecycle: Slice[]
  fileTypes: Slice[]
  /**
   * The documents the file-type facet accounts for: the denominator every
   * `fileTypes` share was divided by. `fileTypes` is only the top five, so
   * this minus their sum is what the other types (and any documents without
   * a type) add up to. 0 until the facets exist.
   */
  fileTypesTotal: number
  contributors: Slice[]
  /**
   * True until the facet response exists. Derived from react-query's
   * `isPending`, NOT `isLoading`: a query that starts offline is paused
   * (`isLoading: false`, `data: undefined`), and gating on `isLoading`
   * rendered four false empty states. The prop keeps its name so the
   * widgets' `WidgetCard isLoading` wiring is unchanged.
   */
  isLoading: boolean
  isError: boolean
  /**
   * The response has documents but no `facets` key. Above 1M readable
   * documents the search service strips the aggregations
   * (facetSkipThreshold, search/internal/service) and `facets` is
   * `omitempty`, so it simply disappears — every derived array is then
   * `[]`. That is UNAVAILABLE, not empty: the widgets must say so rather
   * than claim "No documents added" beside a 1,200,000 Documents KPI.
   */
  isUnavailable: boolean
  refetch: () => void
}

export function useDashboardMetrics(): DashboardMetrics {
  // The labels below (month names, lifecycle states, file types) are built
  // through the i18n singleton, so the memo must follow the active language:
  // `facets` keeps its reference when the language changes. Subscribing with
  // useTranslation re-renders the hook's component on a language switch.
  // resolvedLanguage is not always populated (see LanguageSelector).
  const { i18n } = useTranslation('common')
  const language = i18n.resolvedLanguage ?? i18n.language
  const query = useQuery({
    queryKey: dashboardMetricsKey,
    // Each facet widget shows its own failure and Retry, so the global
    // "Server error" toast would report the same outage twice (and its
    // richColors palette misses AA — found by the R20 axe scan).
    queryFn: () => search(
      { query: '', facets: [...FACETS], page_size: 1, search_mode: 'lexical' },
      { suppressErrorToast: true },
    ),
    staleTime: 120_000,
  })

  const facets = query.data?.facets
  const derived = useMemo(() => {
    // I1: doc_type and author come back truncated to their top 20 buckets,
    // so their own sum undercounts a tenant with more than 20 values.
    // lifecycle_state (size 10, seven states) is never truncated, so its
    // sum is the document total. max() keeps every share at or below 100%
    // if some documents were indexed without a lifecycle_state.
    const lifecycleTotal = bucketTotal(facets?.lifecycle_state)
    const denominator = (buckets: FacetBucket[] | undefined) => Math.max(lifecycleTotal, bucketTotal(buckets))
    const fileTypesTotal = denominator(facets?.doc_type)
    return {
      activity: monthSeries(facets?.created_at),
      lifecycle: toSlices(facets?.lifecycle_state, lifecycleStateLabel, 8),
      fileTypes: toSlices(facets?.doc_type, getMimeTypeLabel, 5, fileTypesTotal),
      fileTypesTotal,
      contributors: toSlices(facets?.author, (v) => v, 5, denominator(facets?.author)),
    }
  // `language` is not read inside: it is the cache key for the labels above.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facets, language])

  return {
    ...derived,
    isLoading: query.isPending,
    isError: query.isError,
    // Number(): C1 showed these response types can't be taken on trust.
    isUnavailable: query.isSuccess && Number(query.data.total_count) > 0 && !query.data.facets,
    refetch: () => { void query.refetch() },
  }
}
