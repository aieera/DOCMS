import { useState } from 'react'
import { Ban, Check, Eye, Play, RotateCcw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { Task } from '@/api/tasks'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { taskActionsBusy, type TaskActions } from '@/hooks/useTaskActions'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { isolate } from '@/lib/bidi'

interface TaskRowMenuProps {
  task: Task
  /**
   * The row's one set of mutations (`useTaskActions`). The row hands it to its
   * checkbox as well, so the two read the same `isPending` and cannot start
   * two calls on one task.
   */
  actions: TaskActions
  onOpen: () => void
}

/** The "…" menu of a task row: Open details, Start, Complete or Reopen, Cancel task, Delete. */
export function TaskRowMenu({ task, actions, onOpen }: TaskRowMenuProps) {
  const { t } = useTranslation('common')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const finished = task.status === 'done' || task.status === 'cancelled'
  // One call at a time on a task, whichever control started it.
  const busy = taskActionsBusy(actions)

  // The drawer and the dialog both record whatever has focus as their opener;
  // wait until the menu has handed focus back to the kebab so closing them
  // returns there instead of to the vanished menu item.
  const items: KebabItem[] = [
    { id: 'open', label: t('tasks.open_details'), icon: Eye, onSelect: () => afterMenuClose(onOpen) },
  ]
  if (task.status === 'open') {
    items.push({ id: 'start', label: t('tasks.start'), icon: Play, disabled: busy, onSelect: () => actions.start.mutate() })
  }
  items.push(
    finished
      ? { id: 'reopen', label: t('tasks.reopen'), icon: RotateCcw, disabled: busy, onSelect: () => actions.reopen.mutate() }
      : { id: 'complete', label: t('tasks.complete'), icon: Check, disabled: busy, onSelect: () => actions.complete.mutate() },
  )
  if (!finished) {
    items.push({ id: 'cancel', label: t('tasks.cancel_task'), icon: Ban, disabled: busy, onSelect: () => actions.cancel.mutate() })
  }
  items.push({
    id: 'delete',
    label: t('tasks.delete_confirm'),
    icon: Trash2,
    destructive: true,
    disabled: busy,
    separatorBefore: true,
    onSelect: () => afterMenuClose(() => setConfirmOpen(true)),
  })

  return (
    <>
      <KebabMenu
        label={t('tasks.row_more', { title: isolate(task.title) })}
        items={items}
        size="sm"
        // Above the row's stretched title cover.
        className="relative z-[1]"
        data-testid={`task-menu-${task.id}`}
      />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('tasks.delete_title')}
        description={t('tasks.delete_desc', { title: isolate(task.title) })}
        confirmLabel={t('tasks.delete_confirm')}
        destructive
        loading={actions.remove.isPending}
        onConfirm={() => actions.remove.mutate(undefined, { onSuccess: () => setConfirmOpen(false) })}
      />
    </>
  )
}
