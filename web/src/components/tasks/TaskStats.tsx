import { useTranslation } from 'react-i18next'

import { KpiCard } from '@/components/dashboard/KpiCard'
import type { TaskStatsValue } from '@/hooks/useTaskCounts'

interface TaskStatsProps {
  /** `undefined` while the counts load: the cards show skeletons, never a 0. */
  stats?: TaskStatsValue
  /**
   * Due today and Overdue are counted over the first 100 open tasks, so past
   * that they are partial; those two cards say so. In progress and Done come
   * from a server total and are exact.
   */
  capped: boolean
  isError: boolean
}

/** The four compact stat cards above the Tasks toolbar. */
export function TaskStats({ stats, capped, isError }: TaskStatsProps) {
  const { t } = useTranslation('common')
  // A failed card is already the "unavailable" state; a caveat about how the
  // counts were taken would read as an error message there.
  const cappedHint = capped && !isError ? t('tasks.stat_capped') : undefined
  // A failure wins over counts kept from an earlier fetch: never a stale number
  // beside the failed mark.
  const shown = isError ? undefined : stats

  return (
    <div className="grid grid-cols-2 gap-4 min-[1100px]:grid-cols-4" data-testid="task-stats">
      <KpiCard
        density="compact"
        tone="foreground"
        label={t('tasks.stat_due_today')}
        value={shown?.dueToday}
        hint={cappedHint}
        isError={isError}
      />
      <KpiCard
        density="compact"
        tone="destructive"
        label={t('tasks.stat_overdue')}
        value={shown?.overdue}
        hint={cappedHint}
        isError={isError}
      />
      <KpiCard
        density="compact"
        tone="chart-5"
        label={t('tasks.stat_in_progress')}
        value={shown?.inProgress}
        isError={isError}
      />
      <KpiCard
        density="compact"
        tone="chart-2"
        label={t('tasks.stat_done')}
        value={shown?.done}
        isError={isError}
      />
    </div>
  )
}
