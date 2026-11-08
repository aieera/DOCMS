import { AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Task } from '@/api/tasks'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { taskDue, type TaskDueKind } from '@/lib/taskDue'

// Overdue is the only kind that leaves the quiet palette, and it never rests on
// colour alone: the 14px icon and the "Overdue ·" words say it too (QA SD-20).
const KIND_CLASS: Record<TaskDueKind, string> = {
  overdue: 'text-destructive font-medium',
  today: 'text-foreground font-semibold',
  tomorrow: 'text-foreground font-medium',
  later: 'text-muted-foreground',
  none: 'text-muted-foreground',
  done: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
}

/** The due-date cell of a task row or card. `className` is for the owner to place it. */
export function TaskDue({ task, className }: { task: Task; className?: string }) {
  // `taskDue` reads the i18next singleton, not this component's `t`. Calling the
  // hook subscribes the component to language changes, so the text re-renders
  // when the language is switched.
  useTranslation('common')
  const { kind, text } = taskDue(task)

  return (
    <span
      className={cn('inline-flex min-w-0 max-w-full items-center gap-1 text-[13px] leading-5', KIND_CLASS[kind], className)}
      data-testid="task-due"
      data-kind={kind}
      // The cell can truncate in a narrow column; the title carries the full text.
      title={isolate(text)}
    >
      {kind === 'overdue' && <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      <bdi className="truncate">{text}</bdi>
    </span>
  )
}
