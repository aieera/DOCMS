import { useTranslation } from 'react-i18next'

import { formatNumber } from '@/lib/formatters'
import { DocumentsAddedBars } from './DocumentsAddedBars'
import { WidgetCard } from './WidgetCard'
import { FACETS_UNAVAILABLE_KEY, monthYearLabel } from './metrics'
import { useDashboardMetrics } from './useDashboardMetrics'

// The loaded body is a stats row plus the chart. The loading skeleton reserves
// the same height, so a slow response does not shove the page down; only the
// skeleton does, so the empty, unavailable and error states size to their
// content instead of keeping a chart-sized hole:
//   stats  : 16px caption + 2px gap + 28px figure = 46px, + 16px below = 62px
//   chart  : 180px (lowered from 220px so the row beside it stays compact)
//   padding: WidgetCard's body is `pb-5` = 20px, and `bodyClassName` lands on
//            that same border-box element, so the min-height includes it.
//   62 + 180 + 20 = 262. Tailwind only emits literal class names, so BODY_CLASS
//   cannot be built from these numbers.
const BODY_CLASS = 'min-h-[262px]'

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      {/* Cut off in a narrow card, each reads whole in a tooltip (QA #17.6). */}
      <dt title={label} className="truncate text-caption text-muted-foreground">{label}</dt>
      <dd title={value} className="mt-0.5 truncate text-xl leading-7 font-semibold tracking-[-0.01em] text-foreground tabular-nums">
        {value}
      </dd>
    </div>
  )
}

/**
 * Documents added per month, as bars. The interval is months, not days,
 * because the `created_at` facet is a date_histogram pinned to calendar
 * month server-side (search/internal/opensearch/facets.go) — so the axis
 * says what the data actually is.
 */
export function DocumentsAddedChart({ className }: { className?: string }) {
  const { t } = useTranslation('common')
  const { activity, isLoading, isError, isUnavailable, refetch } = useDashboardMetrics()

  // `monthSeries` already returns [] for an all-zero window; checking the
  // values here as well keeps this component correct for any series it is
  // handed — a row of zero-height bars is not a chart.
  const hasData = !isUnavailable && activity.some((p) => p.value > 0)

  const total = activity.reduce((sum, p) => sum + p.value, 0)
  // Strict `>` keeps the first month on a tie. The JSX below is built even
  // when WidgetCard shows its empty state, so there must be no `activity[0]`
  // dereference without data.
  const busiest = hasData ? activity.reduce((best, p) => (p.value > best.value ? p : best)) : undefined

  // WidgetCard only withholds the subtitle while loading or failed; guard the
  // empty and unavailable cases too, where there is no first/last month. The
  // ends and the busiest month carry their year (QA #15: "Sep 2026"): the
  // window spans two years. The axis keeps the short month.
  const from = hasData ? monthYearLabel(activity[0].iso) : ''
  const to = hasData ? monthYearLabel(activity[activity.length - 1].iso) : ''
  const busiestLabel = busiest ? monthYearLabel(busiest.iso) : ''
  const subtitle = hasData ? t('dashboard.widgets.activity_range', { from, to }) : undefined
  // Built here, not with `trendSummary`, so the sentence is localised (that
  // helper is English-only). `count` is the number i18next picks the plural
  // form from; `total` is the same number formatted for display.
  const summary = hasData
    ? t('dashboard.widgets.activity_aria', {
      count: total, total: formatNumber(total), from, to, busiest: busiestLabel,
    })
    : ''

  return (
    <WidgetCard
      title={t('dashboard.widgets.activity_title')}
      subtitle={subtitle}
      isLoading={isLoading}
      isError={isError}
      isEmpty={!hasData}
      // I3: the window can be empty while older documents exist, so the
      // copy names the window — never "yet".
      emptyLabel={isUnavailable ? t(FACETS_UNAVAILABLE_KEY) : t('dashboard.widgets.activity_empty')}
      onRetry={refetch}
      className={className}
      bodyClassName={isLoading ? BODY_CLASS : undefined}
    >
      <dl className="mb-4 flex gap-x-8">
        <Stat label={t('dashboard.widgets.last_12_months')} value={formatNumber(total)} />
        <Stat label={t('dashboard.widgets.busiest_month')} value={busiestLabel} />
      </dl>

      <DocumentsAddedBars
        points={activity}
        ariaLabel={summary}
        // Explicit, not the component's default: BODY_CLASS above is this number plus the stats row.
        height={180}
        tableCaption={t('dashboard.widgets.activity_table_caption')}
        columnLabels={[t('dashboard.widgets.col_month'), t('dashboard.widgets.col_documents')]}
      />
    </WidgetCard>
  )
}
