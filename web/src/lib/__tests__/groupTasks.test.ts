import { describe, it, expect } from 'vitest'

import type { Task, TaskStatus } from '@/api/tasks'
import { groupTasks } from '../groupTasks'

const task = (id: string, status: TaskStatus): Task => ({
  id,
  title: id,
  description: '',
  status,
  priority: 'normal',
  source: 'user',
  due_at: null,
  created_by: 'u-1',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  assignees: [],
  documents: [],
})

const ids = (tasks: Task[]) => tasks.map((t) => t.id)

describe('groupTasks', () => {
  it('puts open in To do, in_progress in In progress, and done plus cancelled in Done', () => {
    const groups = groupTasks([
      task('a', 'open'),
      task('b', 'in_progress'),
      task('c', 'done'),
      task('d', 'cancelled'),
      task('e', 'open'),
    ])
    expect(ids(groups.todo)).toEqual(['a', 'e'])
    expect(ids(groups.inProgress)).toEqual(['b'])
    expect(ids(groups.done)).toEqual(['c', 'd'])
  })

  it('keeps the incoming order inside a group (the server already sorted)', () => {
    const groups = groupTasks([task('z', 'done'), task('y', 'cancelled'), task('x', 'done')])
    expect(ids(groups.done)).toEqual(['z', 'y', 'x'])
  })

  it('returns three empty groups for no tasks', () => {
    expect(groupTasks([])).toEqual({ todo: [], inProgress: [], done: [] })
  })

  it('does not lose a status it does not know: it lands in To do', () => {
    const odd = { ...task('q', 'open'), status: 'blocked' } as unknown as Task
    expect(ids(groupTasks([odd]).todo)).toEqual(['q'])
  })
})
