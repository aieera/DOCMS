import { useTranslation } from 'react-i18next'

import { KpiCard } from '@/components/dashboard/KpiCard'
import { FACETS_UNAVAILABLE_KEY } from '@/components/dashboard/metrics'
import { ErrorState } from '@/components/ui/ErrorState'
import { formatNumber, formatPercent } from '@/lib/formatters'
import type { ReportsOverview } from './useReportsOverview'

/** One cell of the Overview grid: a card on its own row on a phone, two across, then four, as on paper. */
const CELL = 'col-span-12 grid min-w-0 shell:col-span-6 wide:col-span-3 print:col-span-3'

/** A card's source: still loading, failed, or answering. */
type Source = { loading: boolean; failed: boolean; unavailable?: boolean }

/** What one card is given for a figure and the note under it, whichever state its source is in. */
function figure(source: Source, value: number | undefined, note: () => string | undefined, failedNote: string) {
  // Failed beats loading beats ready; a stale number from a source that failed is not shown. A
  // figure that is missing from a source that answered cannot be loading: it is unavailable.
  const failed = source.failed || (!source.loading && value === undefined)
  return {
    value: failed || source.loading ? undefined : value,
    isError: failed,
    hint: failed ? failedNote : source.loading ? undefined : note(),
  }
}

/**
 * The four headline figures of the Overview, as the cells of the panel's grid (the caller owns the
 * `grid-cols-12`). Documents and Workspaces come from the workspaces list, Drafts and Awaiting
 * approval from the search index's lifecycle facet, so a failed source fails only its own two
 * cards; when both fail the strip is one ErrorState (the dashboard's `KpiStrip` rule). A figure
 * that is `undefined` is not known and never reads as 0, while a tenant with nothing yet is four
 * real zeros. "Awaiting approval" counts documents in review (the search index), not approval tasks.
 */
export function OverviewKpis({ overview }: { overview: ReportsOverview }) {
  const { t } = useTranslation('common')
  const { kpis, loading, error, unavailable, lifecycleTotal } = overview

  if (error.facets && error.workspaces) {
    return (
      <div className="col-span-12 rounded-xl border border-border bg-card p-5 shadow-sm" data-testid="kpi-strip-error">
        <ErrorState
          size="sm"
          message={t('reports.kpi_load_error')}
          onRetry={() => {
            overview.refetchFacets()
            overview.refetchWorkspaces()
          }}
        />
      </div>
    )
  }

  const workspaces: Source = { loading: loading.workspaces, failed: error.workspaces }
  const facets: Source = { loading: loading.facets, failed: error.facets || unavailable }
  const unableToLoad = t('dashboard.kpi.unable_to_load')
  const facetsFailedNote = unavailable ? t(FACETS_UNAVAILABLE_KEY) : unableToLoad

  const documents = figure(workspaces, kpis.documents, () => t('reports.kpi_documents_note', { count: kpis.workspaces ?? 0 }), unableToLoad)
  const workspaceCount = figure(
    workspaces,
    kpis.workspaces,
    () => t('reports.kpi_workspaces_note', {
      shared: formatNumber(kpis.shared ?? 0),
      private: formatNumber(kpis.private ?? 0),
    }),
    unableToLoad,
  )
  const drafts = figure(
    facets,
    kpis.drafts,
    // 0 drafts needs no share, and 0 documents has no share to take.
    () => (kpis.drafts && lifecycleTotal > 0
      ? t('reports.kpi_drafts_note', { percent: formatPercent(Math.min(1, kpis.drafts / lifecycleTotal)) })
      : t('reports.kpi_no_drafts')),
    facetsFailedNote,
  )
  const inReview = figure(
    facets,
    kpis.inReview,
    () => (kpis.inReview ? t('reports.kpi_in_review_note') : t('reports.kpi_nothing_in_review')),
    facetsFailedNote,
  )

  return (
    <>
      <div className={CELL}><KpiCard label={t('dashboard.kpi.documents')} {...documents} /></div>
      <div className={CELL}><KpiCard label={t('workspaces.title')} {...workspaceCount} /></div>
      <div className={CELL}><KpiCard label={t('reports.kpi_drafts')} {...drafts} /></div>
      <div className={CELL}><KpiCard label={t('dashboard.kpi.awaiting_approval')} {...inReview} /></div>
    </>
  )
}
