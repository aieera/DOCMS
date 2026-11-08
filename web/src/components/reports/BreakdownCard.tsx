import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BreakdownList } from '@/components/dashboard/BreakdownBars'
import { WidgetCard } from '@/components/dashboard/WidgetCard'
import { FACETS_UNAVAILABLE_KEY } from '@/components/dashboard/metrics'
import { ErrorState } from '@/components/ui/ErrorState'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { breakdownOf, sourceOf, type BreakdownGroup } from './breakdown'
import type { ReportsOverview } from './useReportsOverview'

// While loading, the skeleton reserves five bars (the dashboard's reservation); a settled card
// sizes to its rows.
const LOADING_BODY_CLASS = 'min-h-[224px]'

/**
 * The share of the library by workspace, file type or contributor, as proportion bars. The three
 * groups are one control, not a refetch: the workspaces come from the workspaces list and the other
 * two from the facets already loaded, so each group has its own loading, failure and "too many
 * documents" state, and the control stays in every one of them (a failed group must be leavable).
 */
export function BreakdownCard({ overview }: { overview: ReportsOverview }) {
  const { t } = useTranslation('common')
  const [group, setGroup] = useState<BreakdownGroup>('workspace')

  const source = sourceOf(group, overview)
  const { rows, total } = breakdownOf(group, overview, t('reports.other'))
  const settled = !source.loading && !source.error
  const stripped = settled && source.unavailable
  const empty = settled && (stripped || rows.length === 0)

  return (
    <WidgetCard
      // The title block and the three segments share a row only when both fit whole, which they
      // do at full width; beside the Workspace summary (from 1401) the control may take its own
      // row. Either way, never a cut-off title.
      className="[&>header]:flex-wrap"
      title={t('reports.breakdown_title')}
      subtitle={settled && !empty ? t('reports.breakdown_sub', { count: total }) : undefined}
      action={(
        <SegmentedControl
          size="sm"
          aria-label={t('reports.group_by')}
          value={group}
          onValueChange={setGroup}
          options={[
            { value: 'workspace', label: t('workspaces.col_workspace') },
            { value: 'type', label: t('reports.group_type') },
            { value: 'contributor', label: t('reports.group_contributor') },
          ]}
        />
      )}
      // The failure is drawn below, not by the card: the card hides its action on a failure.
      isLoading={source.loading && !source.error}
      isEmpty={empty}
      emptyLabel={stripped ? t(FACETS_UNAVAILABLE_KEY) : t('reports.breakdown_empty')}
      bodyClassName={source.loading && !source.error ? LOADING_BODY_CLASS : undefined}
    >
      {source.error
        ? <ErrorState size="sm" message={t('dashboard.widgets.load_error')} onRetry={source.retry} />
        : <BreakdownList slices={rows} />}
    </WidgetCard>
  )
}
