import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { InspectorPane } from '@/components/ui/InspectorPane'
import { Skeleton } from '@/components/ui/Skeleton'
import { cn } from '@/lib/cn'
import { DETAIL_PANE_FIT } from './clausePanes'

interface ClauseDetailPlaceholderProps {
  state: 'loading' | 'none' | 'gone' | 'failed'
  /** Reads the clause again, for `failed`. */
  onRetry: () => void
}

/** What the detail pane shows without a clause: one on its way, none picked, one that has gone, or a failed read. */
export function ClauseDetailPlaceholder({ state, onRetry }: ClauseDetailPlaceholderProps) {
  const { t } = useTranslation('common')
  const pane = { 'aria-label': t('clauses.detail_label'), width: 440, padding: 20, className: DETAIL_PANE_FIT } as const

  if (state === 'loading') {
    return (
      <InspectorPane {...pane} data-testid="clause-detail-loading">
        <div aria-hidden="true">
          <div className="flex flex-col gap-2.5 border-b px-5 pt-5 pb-4">
            <Skeleton className="h-[22px] w-1/3" />
            <Skeleton className="h-7 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
          <div className="flex flex-col gap-5 px-5 py-4">
            <Skeleton className="h-32 w-full rounded-[10px]" />
            <Skeleton className="h-16 w-full rounded-[10px]" />
            <Skeleton className="h-16 w-full rounded-[10px]" />
          </div>
        </div>
      </InspectorPane>
    )
  }

  if (state === 'failed') {
    return (
      <InspectorPane {...pane} data-testid="clause-detail-failed">
        <div role="status" className="p-5">
          <ErrorState size="sm" message={t('dashboard.widgets.load_error')} onRetry={onRetry} />
        </div>
      </InspectorPane>
    )
  }

  if (state === 'gone') {
    return (
      <InspectorPane {...pane} data-testid="clause-detail-gone">
        <div role="status">
          <EmptyState variant="plain" size="sm" headingLevel={2} title={t('clauses.not_found')} />
        </div>
      </InspectorPane>
    )
  }

  // Below 901px the pane stacks under the list, where an empty one is only a gap.
  return (
    <InspectorPane {...pane} className={cn(DETAIL_PANE_FIT, 'max-[900px]:hidden')} data-testid="clause-detail-none">
      <EmptyState
        variant="plain"
        size="sm"
        headingLevel={2}
        title={t('clauses.none_selected')}
        description={t('clauses.none_selected_desc')}
      />
    </InspectorPane>
  )
}
