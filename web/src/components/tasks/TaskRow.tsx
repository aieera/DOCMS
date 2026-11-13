import type { Task } from '@/api/tasks'
import {
  TaskAssignees,
  TaskCheckbox,
  TaskDocChip,
  TaskDueCell,
  TaskMeta,
  TaskPriorityBadge,
} from '@/components/tasks/TaskParts'
import { TaskRowMenu } from '@/components/tasks/TaskRowMenu'
import { stretchedTarget } from '@/components/ui/CardGrid'
import { useTaskActions } from '@/hooks/useTaskActions'
import { cn } from '@/lib/cn'
import { BidiText } from '@/components/shared/BidiText'

interface TaskRowProps {
  task: Task
  nameOf: (id: string) => string
  onOpen: (id: string) => void
}

// Desktop rows are a seven-track grid (checkbox, title and meta, document chip,
// due, priority, assignees, menu); at 640px and below they stack: checkbox,
// title and menu on one line, the chip, due, priority and assignees wrapping on
// a second line under the title. The title's `::after` covers the row (the row
// is the `relative` ancestor and sets no corner radius for it to follow).
const ROW =
  'relative grid items-center gap-x-3.5 gap-y-2 border-b border-border px-4 py-2.5 last:border-b-0 ' +
  '[--card-radius:0px] hover:bg-muted/60 transition-colors duration-150 motion-reduce:transition-none ' +
  'grid-cols-[28px_minmax(0,1fr)_32px] ' +
  'min-[641px]:grid-cols-[28px_minmax(220px,1fr)_minmax(160px,220px)_120px_88px_56px_32px] min-[641px]:gap-y-0'

// Back on the automatic grid placement from 641px up.
const AUTO_PLACE = 'min-[641px]:col-auto min-[641px]:row-auto'

/** One task in the grouped list: checkbox, title and meta, document chip, due, priority, assignees, menu. */
export function TaskRow({ task, nameOf, onOpen }: TaskRowProps) {
  // One set of mutations per row, shared by the checkbox and the menu.
  const actions = useTaskActions(task)
  const finished = task.status === 'done' || task.status === 'cancelled'
  const hasDocument = (task.documents ?? []).length > 0

  return (
    <li className={ROW} data-testid={`task-row-${task.id}`} data-task-id={task.id}>
      <TaskCheckbox task={task} actions={actions} className={cn('relative z-[1] col-start-1 row-start-1', AUTO_PLACE)} />

      <div className={cn('col-start-2 row-start-1 min-w-0', AUTO_PLACE)}>
        <button
          type="button"
          onClick={() => onOpen(task.id)}
          dir="auto"
          data-testid={`task-open-${task.id}`}
          data-task-title
          className={cn(
            'block max-w-full truncate text-start text-sm font-medium leading-5',
            stretchedTarget,
            finished ? 'text-muted-foreground line-through' : 'text-foreground hover:underline',
          )}
        >
          <BidiText text={task.title} />
        </button>
        <TaskMeta task={task} nameOf={nameOf} />
      </div>

      <div
        className={cn(
          'col-span-2 col-start-2 row-start-2 flex flex-wrap items-center gap-x-3 gap-y-2',
          'min-[641px]:contents',
        )}
      >
        {/* The cell exists on desktop even without a chip, so due and priority keep their tracks. */}
        <div className={cn('min-w-0', !hasDocument && 'max-[640px]:hidden')}>
          <TaskDocChip task={task} />
        </div>

        <TaskDueCell task={task} />

        <TaskPriorityBadge task={task} />

        <div className="min-w-0 justify-self-start">
          <TaskAssignees task={task} nameOf={nameOf} />
        </div>
      </div>

      <div className={cn('col-start-3 row-start-1 justify-self-end', AUTO_PLACE, 'min-[641px]:justify-self-auto')}>
        <TaskRowMenu task={task} actions={actions} onOpen={() => onOpen(task.id)} />
      </div>
    </li>
  )
}
