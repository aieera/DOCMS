// Per-document tasks panel (2026-07-28 task-service design). Shows the tasks linked to one
// document, the reverse of the drawer's document chips, and offers a pre-linked "Add task" button.
//
// It is a bare section (an h2, the button, the list or a dashed empty note): the viewer's Overview
// wraps it in an inspector section, which gives it the padding and the divider. With nothing to
// show it collapses to the create affordance and the note.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { listTasks, taskKeys, type ListTasksParams, type Task, type TaskStatus } from '@/api/tasks'
import { TaskCreateDialog } from '@/components/tasks/TaskCreateDialog'
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer'
import { TaskDue } from '@/components/tasks/TaskDue'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { Spinner } from '@/components/ui/Spinner'
import { formatNumber } from '@/lib/formatters'
import { BidiText } from '@/components/shared/BidiText'

export interface DocumentTasksPanelProps {
  documentId: string
  documentTitle: string
}

// Written out in full (not built from the status) so each key can be found by searching for it.
const STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'tasks.col_open',
  in_progress: 'tasks.col_in_progress',
  done: 'tasks.col_done',
  cancelled: 'tasks.cancelled_badge',
}

export function DocumentTasksPanel({ documentId, documentTitle }: DocumentTasksPanelProps) {
  const { t } = useTranslation(['documents', 'common'])
  const [creating, setCreating] = useState(false)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)

  const params: ListTasksParams = {
    filter: 'all',
    document_id: documentId,
    include_completed: false,
    limit: 20,
  }
  const { data, isLoading } = useQuery({
    queryKey: taskKeys.list(params),
    queryFn: () => listTasks(params),
  })

  const tasks = data?.items ?? []

  return (
    <div className="flex flex-col gap-2" data-testid="document-tasks-panel">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm leading-5 font-semibold">{t('common:tasks.title')}</h2>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-[13px]"
          onClick={() => setCreating(true)}
          data-testid="document-new-task"
        >
          <Plus aria-hidden />
          {t('viewer.tasks.add')}
        </Button>
      </div>

      {isLoading ? (
        <Spinner />
      ) : tasks.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-3 text-center text-[13px] text-muted-foreground">
          {t('viewer.tasks.empty')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {tasks.map((task) => (
            <DocumentTaskRow key={task.id} task={task} onOpen={() => setOpenTaskId(task.id)} />
          ))}
        </ul>
      )}

      <TaskCreateDialog
        open={creating}
        onOpenChange={setCreating}
        defaultDocument={{ document_id: documentId, title: documentTitle }}
      />
      <TaskDetailDrawer taskId={openTaskId} onClose={() => setOpenTaskId(null)} />
    </div>
  )
}

function DocumentTaskRow({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const { t } = useTranslation('common')
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="w-full rounded-md border border-border/60 p-2 text-start hover:bg-muted/40"
        data-testid={`document-task-${task.id}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span dir="auto" className="truncate text-sm font-medium">
            <BidiText text={task.title} />
          </span>
          <Badge variant="secondary" className="shrink-0 text-[10px]">
            {STATUS_LABEL[task.status] ? t(STATUS_LABEL[task.status]) : task.status}
          </Badge>
        </div>
        <div className="mt-0.5 flex items-center gap-3 text-xs text-muted-foreground">
          {task.assignees.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <Users aria-hidden className="h-3 w-3" />
              {formatNumber(task.assignees.length)}
            </span>
          )}
          {task.due_at && <TaskDue task={task} className="text-xs" />}
        </div>
      </button>
    </li>
  )
}
