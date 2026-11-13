// The pieces a task row (list) and a task card (board) draw the same way, so the
// two layouts cannot drift apart: the completion checkbox, the "from" line, the
// document chip, the due cell, the priority badge and the assignees.
import { Link } from '@tanstack/react-router'
import { FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Task } from '@/api/tasks'
import { TaskDue } from '@/components/tasks/TaskDue'
import { AvatarStack } from '@/components/ui/AvatarStack'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/shadcn/button'
import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { taskActionsBusy, type TaskActions } from '@/hooks/useTaskActions'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { PRIORITY_TONE, priorityLabel } from '@/lib/taskPriority'
import { useAuthStore } from '@/store/authStore'
import { BidiText } from '@/components/shared/BidiText'

// The assignees' names for the stack's accessible name; each name is isolated
// so one in the other script cannot reorder the sentence around it.
const nameList = (names: string[]) => names.map(isolate).join(', ')

/**
 * The completion box. Checked = the task is done. Not optimistic: it shows the
 * task's status and waits for the lists to refetch. While any call on the task
 * runs it is `aria-disabled` and ignores activation, but is never natively
 * `disabled`: a disabled control that holds focus drops it to <body>. A
 * cancelled task cannot be completed, so that box is disabled for good (it is
 * never the control the user is on).
 */
export function TaskCheckbox({
  task,
  actions,
  className,
}: {
  task: Task
  actions: TaskActions
  className?: string
}) {
  const { t } = useTranslation('common')
  const done = task.status === 'done'
  const busy = taskActionsBusy(actions)
  const toggling = actions.complete.isPending || actions.reopen.isPending

  return (
    <Checkbox
      size="lg"
      checked={done}
      disabled={task.status === 'cancelled'}
      aria-disabled={busy || undefined}
      aria-busy={toggling || undefined}
      aria-label={t(done ? 'tasks.mark_undone' : 'tasks.mark_done', { title: isolate(task.title) })}
      onCheckedChange={(next) => {
        if (busy) return
        if (next === true) actions.complete.mutate()
        else actions.reopen.mutate()
      }}
      // The dimmed look the disabled attribute used to give.
      className={cn('aria-disabled:cursor-not-allowed aria-disabled:opacity-50', className)}
      data-testid={`task-check-${task.id}`}
    />
  )
}

/**
 * Who it is from: a workflow, the user themself, the user for others ("You
 * asked Ada Lovelace +1": the first person other than the user, then the count
 * of the rest) or someone else; then " · " and the description.
 */
export function TaskMeta({
  task,
  nameOf,
  className,
}: {
  task: Task
  nameOf: (id: string) => string
  className?: string
}) {
  const { t } = useTranslation('common')
  const meId = useAuthStore((s) => s.user?.id)
  const assignees = task.assignees ?? []

  let from: string
  let more = 0
  if (task.source === 'workflow') {
    from = t('tasks.from_workflow')
  } else if (meId && task.created_by === meId) {
    const others = assignees.filter((a) => a.user_id !== meId)
    from =
      others.length === 0
        ? t('tasks.from_you')
        : t('tasks.you_asked', { name: isolate(nameOf(others[0].user_id)) })
    more = Math.max(0, others.length - 1)
  } else {
    from = t('tasks.from_person', { name: isolate(nameOf(task.created_by)) })
  }

  return (
    <p className={cn('truncate text-xs leading-4 text-muted-foreground', className)} data-testid="task-meta">
      {from}
      {more > 0 && (
        <>
          {' '}
          <bdi>+{formatNumber(more)}</bdi>
        </>
      )}
      {task.description && (
        <>
          {' · '}
          <bdi><BidiText text={task.description} /></bdi>
        </>
      )}
    </p>
  )
}

/** A link to the first linked document, "+N" when more are linked (the drawer lists all); nothing without one. */
export function TaskDocChip({ task }: { task: Task }) {
  const documents = task.documents ?? []
  const first = documents[0]
  if (!first) return null
  return (
    <Link
      to="/workspaces/$workspaceId/documents/$documentId"
      params={{ workspaceId: first.workspace_id, documentId: first.document_id }}
      title={isolate(first.title)}
      data-testid={`task-doc-link-${task.id}`}
      className={cn(
        'relative z-[1] inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md bg-muted px-2',
        'text-xs text-foreground transition-colors duration-150 hover:bg-foreground/10 motion-reduce:transition-none',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
      )}
    >
      <FileText aria-hidden="true" className="h-3 w-3 shrink-0 text-muted-foreground" />
      <bdi className="min-w-0 truncate">{first.title}</bdi>
      {documents.length > 1 && (
        <span className="shrink-0 text-muted-foreground">
          <bdi>+{formatNumber(documents.length - 1)}</bdi>
        </span>
      )}
    </Link>
  )
}

/** The due text, or the Cancelled badge in its place (cancelled is a state, not a date). */
export function TaskDueCell({ task }: { task: Task }) {
  const { t } = useTranslation('common')
  if (task.status === 'cancelled') {
    return (
      <StatusBadge tone="muted" className="justify-self-start" data-testid="task-cancelled">
        {t('tasks.cancelled_badge')}
      </StatusBadge>
    )
  }
  // Above the title's stretched cover so its full-text tooltip is reachable;
  // `justify-self-start` keeps the raised area to the text, so the rest of the
  // cell still opens the task.
  return <TaskDue task={task} className="relative z-[1] justify-self-start" />
}

export function TaskPriorityBadge({ task }: { task: Task }) {
  return (
    <StatusBadge
      tone={PRIORITY_TONE[task.priority] ?? 'muted'}
      className="justify-self-start"
      data-testid="task-priority"
    >
      {priorityLabel(task.priority)}
    </StatusBadge>
  )
}

/** Two avatars and a "+N" chip (56px) named "Assigned to …", or a dash named "Unassigned". */
export function TaskAssignees({ task, nameOf }: { task: Task; nameOf: (id: string) => string }) {
  const { t } = useTranslation('common')
  const people = (task.assignees ?? []).map((a) => ({ id: a.user_id, name: nameOf(a.user_id) }))
  if (people.length === 0) {
    return (
      <span role="img" aria-label={t('tasks.unassigned')} className="text-sm text-muted-foreground">
        —
      </span>
    )
  }
  return (
    <AvatarStack
      people={people}
      max={2}
      // 24 + 16 + 16 = 56px: two avatars and the +N chip fill the row's track.
      size={24}
      label={t('tasks.assigned_to', { names: nameList(people.map((p) => p.name)) })}
    />
  )
}

/**
 * What the Done group (or lane) says while completed tasks are hidden, with the button that flips
 * the page's switch. `count` is the server's count of completed tasks (the Done stat card's): with
 * it the line says how many are hidden, and with none there is nothing to show, so no button. It is
 * absent while the count loads (or failed), and the line falls back to the plain wording.
 */
export function CompletedHidden({
  onToggle,
  count,
  className,
}: {
  onToggle: () => void
  count?: number
  className?: string
}) {
  const { t } = useTranslation('common')
  if (count === 0) {
    return <span className={className}>{t('tasks.completed_none')}</span>
  }
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      <span>{count === undefined ? t('tasks.completed_hidden') : t('tasks.completed_hidden_count', { count })}</span>
      <Button variant="ghost" size="sm" onClick={onToggle}>
        {t('tasks.show_completed')}
      </Button>
    </div>
  )
}
