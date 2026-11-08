// The five task actions one row, card or menu can raise. `TaskRow` calls this
// once and hands the result to `TaskRowMenu`, so the checkbox and the kebab
// read the same `isPending` and cannot start two calls on one task.
import { useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import {
  cancelTask,
  completeTask,
  deleteTask,
  invalidateTasks,
  reopenTask,
  startTask,
  type Task,
} from '@/api/tasks'
import { useAppMutation } from '@/hooks/useAppMutation'
import { useTaskFocus } from '@/hooks/useTaskFocusRestore'
import { notify } from '@/lib/notify'

type TaskMutation = UseMutationResult<unknown, unknown, void>

export interface TaskActions {
  start: TaskMutation
  complete: TaskMutation
  reopen: TaskMutation
  cancel: TaskMutation
  remove: TaskMutation
}

/** True while any of the five calls runs: one call at a time on a task, whichever control started it. */
export const taskActionsBusy = (actions: TaskActions) => Object.values(actions).some((m) => m.isPending)

export function useTaskActions(task: Pick<Task, 'id'>): TaskActions {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const focus = useTaskFocus()
  const { id } = task

  // Returning the invalidation keeps `isPending` true until the lists have
  // refetched, so a checkbox does not re-enable against the stale status.
  // Passing onError replaces useAppMutation's default sonner toast, so a
  // failure raises exactly one toast. The page is told when a call starts and
  // when it succeeds (before the lists refetch), so it can put keyboard focus
  // back when this task's row moves or goes (useTaskFocusRestore); a failed
  // call moves nothing and hands it nothing.
  const options = (mutationFn: () => Promise<unknown>) => ({
    mutationFn,
    onMutate: () => focus.started(id),
    onSuccess: () => {
      focus.succeeded(id)
      return invalidateTasks(qc)
    },
    onError: (e: unknown) => {
      notify.error(readErrorMessage(e) ?? t('tasks.task_error'))
    },
  })

  const start = useAppMutation(options(() => startTask(id)))
  const complete = useAppMutation(options(() => completeTask(id)))
  const reopen = useAppMutation(options(() => reopenTask(id)))
  const cancel = useAppMutation(options(() => cancelTask(id)))
  const remove = useAppMutation(options(() => deleteTask(id)))

  return { start, complete, reopen, cancel, remove }
}
