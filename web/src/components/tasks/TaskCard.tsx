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
import { interactiveCard, stretchedTarget } from '@/components/ui/CardGrid'
import { useTaskActions } from '@/hooks/useTaskActions'
import { cn } from '@/lib/cn'
import { BidiText } from '@/components/shared/BidiText'

interface TaskCardProps {
  task: Task
  nameOf: (id: string) => string
  onOpen: (id: string) => void
}

/**
 * One task on the board: the row's parts in a radius-10 card. The title is the
 * stretched target (the whole card opens the task); the checkbox, the document
 * chip, the due text and the menu sit above that cover.
 */
export function TaskCard({ task, nameOf, onOpen }: TaskCardProps) {
  // One set of mutations per card, shared by the checkbox and the menu.
  const actions = useTaskActions(task)
  const finished = task.status === 'done' || task.status === 'cancelled'
  const hasDocument = (task.documents ?? []).length > 0

  return (
    <li
      className={cn(
        interactiveCard,
        'flex flex-col gap-2.5 rounded-[10px] border border-border bg-card p-3.5 text-card-foreground shadow-xs',
        // The title's cover follows the card's corner.
        '[--card-radius:10px]',
      )}
      data-testid={`kanban-card-${task.id}`}
      data-task-id={task.id}
    >
      <div className="flex items-start gap-2.5">
        <TaskCheckbox task={task} actions={actions} className="relative z-[1] mt-px" />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onOpen(task.id)}
            dir="auto"
            data-testid={`kanban-open-${task.id}`}
            data-task-title
            className={cn(
              'block max-w-full text-start text-sm font-medium leading-5',
              stretchedTarget,
              finished ? 'text-muted-foreground line-through' : 'text-foreground hover:underline',
            )}
          >
            {/* A card is narrow: the title wraps (three lines at most) instead of truncating.
                The clamp sits on an inner span because `display: block` on the button would
                win over the clamp's `-webkit-box`. */}
            <span className="line-clamp-3 [overflow-wrap:anywhere]"><BidiText text={task.title} /></span>
          </button>
          <TaskMeta task={task} nameOf={nameOf} />
        </div>
        {/* The kebab's 32px box would push the first line down; it hangs into the card's padding. */}
        <div className="-me-1.5 -mt-1.5 shrink-0">
          <TaskRowMenu task={task} actions={actions} onOpen={() => onOpen(task.id)} />
        </div>
      </div>

      {hasDocument && (
        <div className="flex min-w-0">
          <TaskDocChip task={task} />
        </div>
      )}

      {/* Priority, due, assignees on one line while they fit; in a narrow lane the
          assignees drop to a second line at the inline end rather than the due
          text being cut ("Overdue · …"). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <TaskPriorityBadge task={task} />
        <div className="min-w-max flex-1">
          <TaskDueCell task={task} />
        </div>
        <div className="ms-auto">
          <TaskAssignees task={task} nameOf={nameOf} />
        </div>
      </div>
    </li>
  )
}
