import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Task } from '@/api/tasks'
import { TaskCard } from '@/components/tasks/TaskCard'
import { CompletedHidden } from '@/components/tasks/TaskParts'
import { CountPill } from '@/components/ui/CountPill'
import { groupTasks } from '@/lib/groupTasks'
import { toneVar, type DotTone } from '@/lib/tones'

interface TaskBoardProps {
  tasks: Task[]
  showCompleted: boolean
  /** Flips the page's Show completed switch (the Done lane's own button). */
  onToggleCompleted: () => void
  /**
   * How many completed tasks the server holds (the Done stat card's number), so a Done lane that
   * hides them can say so and count them instead of reading 0 beside "Done 3". Ignored while
   * completed tasks are shown (the lane then counts its cards). `null`: the count is still loading,
   * and the lane shows no number and no line until it is known (re-review N5); `undefined`: there
   * is no count, and the lane says only that completed tasks are hidden.
   */
  hiddenCompleted?: number | null
  onOpen: (id: string) => void
  nameOf: (id: string) => string
  /** Drawn under the lanes (the pager). */
  footer?: ReactNode
}

interface LaneProps {
  testId: string
  label: string
  tone: DotTone
  tasks: Task[]
  /** The count in the lane's heading; the number of cards when absent; none while `null` (loading). */
  count?: number | null
  /** What an empty lane says. */
  empty: ReactNode
  nameOf: (id: string) => string
  onOpen: (id: string) => void
}

function Lane({ testId, label, tone, tasks, count, empty, nameOf, onOpen }: LaneProps) {
  const headingId = useId()
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-2.5 rounded-[14px] bg-muted/60 p-3"
    >
      <div className="flex items-center gap-2 px-1 py-0.5">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: toneVar(tone) }}
        />
        <h2 id={headingId} className="text-sm font-semibold text-foreground">
          {label}
        </h2>
        {count !== null && <CountPill count={count ?? tasks.length} variant="inline" />}
      </div>
      {tasks.length > 0 ? (
        <ul className="flex flex-col gap-2.5">
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} nameOf={nameOf} onOpen={onOpen} />
          ))}
        </ul>
      ) : (
        <div className="px-1 py-4 text-center text-[13px] text-muted-foreground">
          {empty}
        </div>
      )}
    </section>
  )
}

/**
 * The Tasks board: To do, In progress and Done lanes (Done holds the finished
 * and the cancelled), one column on a phone and three from 1100px. The lanes
 * come from the same `groupTasks` as the list's groups. All three are always
 * drawn, each with its own line when it is empty (QA #12: a board with nothing
 * open used to be replaced by the page's empty state and showed no columns).
 */
export function TaskBoard({
  tasks,
  showCompleted,
  onToggleCompleted,
  hiddenCompleted,
  onOpen,
  nameOf,
  footer,
}: TaskBoardProps) {
  const { t } = useTranslation('common')
  const groups = groupTasks(tasks)

  return (
    <div className="flex flex-col gap-4" data-testid="task-kanban">
      <div className="grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-3">
        <Lane
          testId="col-open"
          label={t('tasks.col_open')}
          tone="muted"
          tasks={groups.todo}
          empty={t('tasks.lane_empty_open')}
          nameOf={nameOf}
          onOpen={onOpen}
        />
        <Lane
          testId="col-in-progress"
          label={t('tasks.col_in_progress')}
          tone="chart-5"
          tasks={groups.inProgress}
          empty={t('tasks.lane_empty_in_progress')}
          nameOf={nameOf}
          onOpen={onOpen}
        />
        <Lane
          testId="col-done"
          label={t('tasks.col_done')}
          tone="chart-2"
          tasks={groups.done}
          count={showCompleted ? undefined : hiddenCompleted}
          nameOf={nameOf}
          onOpen={onOpen}
          empty={
            showCompleted ? (
              t('tasks.lane_empty_done')
            ) : hiddenCompleted === null ? null : (
              <CompletedHidden onToggle={onToggleCompleted} count={hiddenCompleted} className="justify-center" />
            )
          }
        />
      </div>
      {footer}
    </div>
  )
}
