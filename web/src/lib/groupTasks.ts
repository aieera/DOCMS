import type { Task } from '@/api/tasks'

export interface TaskGroups {
  /** `open`. */
  todo: Task[]
  /** `in_progress`. */
  inProgress: Task[]
  /** `done` and `cancelled`: a cancelled task is finished work, drawn with the done ones. */
  done: Task[]
}

/**
 * The three groups of the Tasks list and the three lanes of its board. The
 * server already sorted the page, so each group keeps the incoming order. A
 * status this client does not know lands in To do rather than disappearing.
 */
export function groupTasks(tasks: readonly Task[]): TaskGroups {
  const groups: TaskGroups = { todo: [], inProgress: [], done: [] }
  for (const task of tasks) {
    if (task.status === 'in_progress') groups.inProgress.push(task)
    else if (task.status === 'done' || task.status === 'cancelled') groups.done.push(task)
    else groups.todo.push(task)
  }
  return groups
}
