import { useTranslation } from 'react-i18next'

import { WidgetCard } from '@/components/dashboard/WidgetCard'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { computeHighlights, type Highlight } from './highlights'
import type { ReportsOverview } from './useReportsOverview'

const SKELETON_ROWS = 3

function SkeletonRow() {
  return (
    <li className="flex items-start gap-3" data-testid="highlight-skeleton">
      <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
      <div className="flex-1 space-y-1.5 pt-0.5">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </li>
  )
}

function HighlightRow({ highlight }: { highlight: Highlight }) {
  const { t } = useTranslation('common')
  const Icon = highlight.icon
  return (
    <li className="flex items-start gap-3">
      <span data-testid="highlight-tile" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0">
        {/* break-words: a workspace name with no spaces in it wraps instead of leaving the card. */}
        <p className="break-words text-sm font-medium leading-5 text-foreground">{t(highlight.titleKey, highlight.values)}</p>
        {highlight.noteKey && (
          <p className="break-words text-xs leading-4 text-muted-foreground">{t(highlight.noteKey, highlight.values)}</p>
        )}
      </div>
    </li>
  )
}

/**
 * What stands out in the selected range: when the documents arrived, where they stand in their
 * lifecycle, and whether one workspace holds most of the library (`computeHighlights`).
 *
 * The rows are only as good as the sources behind them, and `computeHighlights` cannot tell a
 * source that is down from one that is empty: with the facets failed or stripped (above a million
 * documents) an empty series beside workspace documents reads as "nothing was added", which is
 * false. So the facet rows are asked for only while the facets answered (by the flags, never by an
 * empty array: a failed refetch leaves the last payload in place), and the workspace row only while
 * the workspaces did. With nothing left, a source that is down says "Highlights unavailable." and
 * offers Retry; healthy sources say nothing stands out. The sentences hold formatted figures, so
 * they are recomputed on every render and follow the language.
 */
export function HighlightsCard({ overview }: { overview: ReportsOverview }) {
  const { t } = useTranslation('common')
  const title = t('reports.highlights_title')
  const loading = overview.loading.facets || overview.loading.workspaces
  const facetsDown = overview.error.facets || overview.unavailable
  const workspacesDown = overview.error.workspaces

  const rows = loading ? [] : computeHighlights({
    range: overview.range,
    activity: facetsDown ? [] : overview.activity,
    lifecycle: facetsDown ? [] : overview.lifecycle.map((s) => ({ state: s.key, count: s.value })),
    workspaces: workspacesDown ? [] : overview.workspaces.map((w) => ({ name: w.name, documents: Number(w.document_count) })),
  }, new Date()).filter((h) => !facetsDown || h.id === 'concentration')

  const unavailable = !loading && rows.length === 0 && (facetsDown || workspacesDown)
  const retry = () => {
    if (facetsDown) overview.refetchFacets()
    if (workspacesDown) overview.refetchWorkspaces()
  }

  return (
    <WidgetCard
      title={title}
      subtitle={t('reports.highlights_sub')}
      isEmpty={!loading && rows.length === 0 && !unavailable}
      emptyLabel={t('reports.highlights_none')}
    >
      {loading ? (
        <div aria-busy="true">
          <span className="sr-only" role="status">{t('dashboard.widgets.loading_title', { title })}</span>
          <ul aria-hidden className="flex flex-col gap-3.5">
            {Array.from({ length: SKELETON_ROWS }, (_, i) => <SkeletonRow key={i} />)}
          </ul>
        </div>
      ) : unavailable ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-muted-foreground">{t('reports.unavailable')}</p>
          <Button variant="outline" size="sm" onClick={retry}>{t('actions.retry')}</Button>
        </div>
      ) : (
        <ul aria-label={title} className="flex flex-col gap-3.5">
          {rows.map((h) => <HighlightRow key={h.id} highlight={h} />)}
        </ul>
      )}
    </WidgetCard>
  )
}
