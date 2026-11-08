import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Task } from '@/api/tasks'
import { CompletedHidden } from '@/components/tasks/TaskParts'
import { TaskRow } from '@/components/tasks/TaskRow'
import { Card } from '@/components/ui/card'
import { CountPill } from '@/components/ui/CountPill'
import { groupTasks } from '@/lib/groupTasks'
import { toneVar, type DotTone } from '@/lib/tones'

interface TaskListProps {
  tasks: Task[]
  showCompleted: boolean
  /** Flips the page's Show completed switch (the Done group's own button). */
  onToggleCompleted: () => void
  /** The server's count of completed tasks, for the hidden Done group; `null` while loading (see TaskBoard). */
  hiddenCompleted?: number | null
  onOpen: (id: string) => void
  nameOf: (id: string) => string
  /** Drawn inside the card, under the groups (the pager). */
  footer?: ReactNode
}

interface GroupProps {
  label: string
  tone: DotTone
  tasks: Task[]
  /** The count in the group's heading; the number of rows when absent; none while `null` (loading). */
  count?: number | null
  /** What an empty group says, in place of the default "Nothing here." (`null`: nothing yet). */
  empty?: ReactNode
  nameOf: (id: string) => string
  onOpen: (id: string) => void
}

function Group({ label, tone, tasks, count, empty, nameOf, onOpen }: GroupProps) {
  const { t } = useTranslation('common')
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="border-b border-border last:border-b-0">
      <div className="flex h-10 items-center gap-2 border-b border-border bg-muted/45 px-4">
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: toneVar(tone) }}
        />
        <h2 id={headingId} className="text-[13px] font-semibold text-foreground">
          {label}
        </h2>
        {count !== null && <CountPill count={count ?? tasks.length} variant="inline" />}
      </div>
      {tasks.length > 0 ? (
        <ul>
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} nameOf={nameOf} onOpen={onOpen} />
          ))}
        </ul>
      ) : (
        <div className="px-4 py-3 text-[13px] text-muted-foreground">{empty === undefined ? t('tasks.nothing_here') : empty}</div>
      )}
    </section>
  )
}

/**
 * The Tasks list: one card holding the To do, In progress and Done groups.
 * The rows keep an 800px width and the card scrolls sideways when the page is
 * narrower (below 641px they stack instead, see TaskRow).
 */
export function TaskList({
  tasks,
  showCompleted,
  onToggleCompleted,
  hiddenCompleted,
  onOpen,
  nameOf,
  footer,
}: TaskListProps) {
  const { t } = useTranslation('common')
  const groups = groupTasks(tasks)

  return (
    <Card className="overflow-hidden" data-testid="task-table">
      <div className="overflow-x-auto">
        <div className="min-[641px]:min-w-[800px]">
          <Group label={t('tasks.col_open')} tone="muted" tasks={groups.todo} nameOf={nameOf} onOpen={onOpen} />
          <Group
            label={t('tasks.col_in_progress')}
            tone="chart-5"
            tasks={groups.inProgress}
            nameOf={nameOf}
            onOpen={onOpen}
          />
          <Group
            label={t('tasks.col_done')}
            tone="chart-2"
            tasks={groups.done}
            count={showCompleted ? undefined : hiddenCompleted}
            nameOf={nameOf}
            onOpen={onOpen}
            empty={
              showCompleted ? undefined : hiddenCompleted === null ? null : (
                <CompletedHidden onToggle={onToggleCompleted} count={hiddenCompleted} />
              )
            }
          />
        </div>
      </div>
      {footer}
    </Card>
  )
}
