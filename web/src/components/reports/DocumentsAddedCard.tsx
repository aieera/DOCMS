import { useTranslation } from 'react-i18next'

import { DocumentsAddedBars } from '@/components/dashboard/DocumentsAddedBars'
import { WidgetCard } from '@/components/dashboard/WidgetCard'
import { FACETS_UNAVAILABLE_KEY, monthYearLabel, type Point } from '@/components/dashboard/metrics'
import { formatNumber } from '@/lib/formatters'

/** The chart is taller than the dashboard's 180px: this card is the Overview's lead. */
const CHART_HEIGHT = 220
// The loading skeleton reserves the loaded body so a slow response does not shove the page down:
// the chart plus WidgetCard's `pb-5` (20px), which `bodyClassName` lands on (the same border-box).
// Tailwind only emits literal class names, so this cannot be built from the numbers.
const BODY_CLASS = 'min-h-[240px]'

export interface DocumentsAddedCardProps {
  /** The months of the selected range (`ReportsOverview.activity`). */
  points: Point[]
  /** "May – Oct 2026" (`rangeLabel(points)`); empty when there are no months. */
  rangeLabel: string
  /**
   * Where the facets are. `unavailable` is the search service having stripped them (above a
   * million documents): not "none were added".
   */
  state: 'loading' | 'error' | 'unavailable' | 'ready'
  onRetry: () => void
}

/**
 * Documents added per month over the selected range, as bars. The period total sits at the
 * header's end under "In this period", only once there is a figure to show: not while loading, and
 * not for a state that has none. The chart's text alternative names the total, the ends of the
 * range and the busiest month, each with its year (QA #15).
 */
export function DocumentsAddedCard({ points, rangeLabel, state, onRetry }: DocumentsAddedCardProps) {
  const { t } = useTranslation('common')
  const ready = state === 'ready'

  const total = ready ? points.reduce((n, p) => (Number.isFinite(p.value) && p.value > 0 ? n + p.value : n), 0) : 0
  const hasData = ready && total > 0
  // Strict `>` keeps the first month on a tie. Nothing below dereferences `points[0]` without data.
  const busiest = hasData ? points.reduce((best, p) => (p.value > best.value ? p : best)) : undefined
  const summary = busiest
    ? t('dashboard.widgets.activity_aria', {
      count: total,
      total: formatNumber(total),
      from: monthYearLabel(points[0].iso),
      to: monthYearLabel(points[points.length - 1].iso),
      busiest: monthYearLabel(busiest.iso),
    })
    : ''

  return (
    <WidgetCard
      title={t('dashboard.widgets.activity_title')}
      subtitle={ready && rangeLabel ? t('reports.added_sub', { rangeLabel }) : undefined}
      // A caption over a 28px total is taller than the title line (PF-19).
      actionAlign="start"
      action={hasData ? (
        <div className="flex flex-col items-end">
          <span className="text-xs leading-4 text-muted-foreground">{t('reports.in_period')}</span>
          <span className="text-xl leading-7 font-semibold tracking-[-0.01em] text-foreground tabular-nums">
            {formatNumber(total)}
          </span>
        </div>
      ) : undefined}
      isLoading={state === 'loading'}
      isError={state === 'error'}
      isEmpty={state === 'unavailable' || (ready && !hasData)}
      emptyLabel={state === 'unavailable' ? t(FACETS_UNAVAILABLE_KEY) : t('reports.added_empty')}
      onRetry={onRetry}
      bodyClassName={state === 'loading' ? BODY_CLASS : undefined}
    >
      <DocumentsAddedBars
        points={points}
        ariaLabel={summary}
        height={CHART_HEIGHT}
        tableCaption={t('dashboard.widgets.activity_table_caption')}
        columnLabels={[t('dashboard.widgets.col_month'), t('dashboard.widgets.col_documents')]}
      />
    </WidgetCard>
  )
}
