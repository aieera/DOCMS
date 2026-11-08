import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/tasks')>()),
  listTasks: vi.fn(),
}))
vi.mock('@/api/workflows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workflows')>()),
  getMyTasks: vi.fn(),
}))

import { listTasks, type ListTasksParams, type Task, type TaskPage } from '@/api/tasks'
import { getMyTasks, type WorkflowTask } from '@/api/workflows'
import { useTaskCounts, useTaskStats } from '@/hooks/useTaskCounts'

const mockedList = vi.mocked(listTasks)
const mockedApprovals = vi.mocked(getMyTasks)

// Noon on 27 Oct 2026, local time: every case below is a local calendar-day
// comparison against this instant.
const NOW = new Date(2026, 9, 27, 12)
const at = (day: number, h: number, m = 0) => new Date(2026, 9, day, h, m).toISOString()

function task(id: string, due_at: string | null, status: Task['status'] = 'open'): Task {
  return {
    id,
    title: id,
    description: '',
    status,
    priority: 'normal',
    source: 'user',
    due_at,
    created_by: 'u-1',
    created_at: at(1, 9),
    updated_at: at(1, 9),
    assignees: [],
    documents: [],
  }
}

const page = (items: Task[], total: number | string = items.length): TaskPage =>
  ({ items, total, limit: 100, offset: 0 }) as TaskPage

/** Resolve each request by its params; `by` gets the params and returns the page. */
function answer(by: (p: ListTasksParams) => TaskPage | Promise<TaskPage>) {
  mockedList.mockImplementation(async (p = {}) => by(p))
}

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mockedList.mockReset()
  mockedApprovals.mockReset()
  mockedApprovals.mockResolvedValue([])
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useTaskStats', () => {
  const statsAnswer = (open: Task[], openTotal: number | string = open.length) =>
    answer((p) => {
      if (p.status === 'in_progress') return page([], 3)
      if (p.status === 'done') return page([], '12')
      return page(open, openTotal)
    })

  it('issues exactly three requests for a scope', async () => {
    statsAnswer([])
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(result.current.stats).toBeDefined())

    expect(mockedList).toHaveBeenCalledTimes(3)
    expect(mockedList).toHaveBeenCalledWith({ filter: 'mine', limit: 100 })
    expect(mockedList).toHaveBeenCalledWith({ filter: 'mine', status: 'in_progress', limit: 1 })
    expect(mockedList).toHaveBeenCalledWith({ filter: 'mine', status: 'done', limit: 1 })
  })

  it('counts due today and overdue by local calendar day over the open page', async () => {
    statsAnswer([
      task('today-late', at(27, 23, 59)),
      task('today-early', at(27, 0, 0)),
      task('yesterday', at(26, 23, 59), 'in_progress'),
      task('last-week', at(20, 9)),
      task('tomorrow', at(28, 0, 0)),
      task('no-due', null),
      task('zero-time', '0001-01-01T00:00:00Z'),
      task('garbage', 'not a date'),
    ])
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(result.current.stats).toBeDefined())

    expect(result.current.stats).toEqual({ dueToday: 2, overdue: 2, inProgress: 3, done: 12 })
  })

  it('never counts a finished task as overdue', async () => {
    statsAnswer([task('done-late', at(1, 9), 'done'), task('cancelled-late', at(1, 9), 'cancelled')])
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(result.current.stats).toBeDefined())

    expect(result.current.stats?.overdue).toBe(0)
  })

  it('returns the open total, and capped only past 100', async () => {
    statsAnswer([], 100)
    const at100 = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(at100.result.current.stats).toBeDefined())
    expect(at100.result.current.total).toBe(100)
    expect(at100.result.current.capped).toBe(false)

    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    statsAnswer([], 101)
    const at101 = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(at101.result.current.stats).toBeDefined())
    expect(at101.result.current.total).toBe(101)
    expect(at101.result.current.capped).toBe(true)
  })

  it('reads a string total from the gateway as a number', async () => {
    statsAnswer([], '101')
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })
    await waitFor(() => expect(result.current.stats).toBeDefined())

    expect(result.current.total).toBe(101)
    expect(result.current.capped).toBe(true)
    expect(result.current.stats?.done).toBe(12)
  })

  it('has no stats until all three requests resolve', async () => {
    let release: (p: TaskPage) => void = () => {}
    answer((p) => {
      if (p.status === 'done') return new Promise<TaskPage>((resolve) => (release = resolve))
      return page([], 1)
    })
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })

    await waitFor(() => expect(result.current.total).toBe(1))
    expect(result.current.stats).toBeUndefined()
    expect(result.current.isError).toBe(false)

    release(page([], 4))
    await waitFor(() => expect(result.current.stats).toBeDefined())
    expect(result.current.stats?.done).toBe(4)
  })

  it('reports isError, and no stats, when any request rejects', async () => {
    answer((p) => {
      if (p.status === 'in_progress') return Promise.reject(new Error('boom'))
      return page([], 1)
    })
    const { result } = renderHook(() => useTaskStats('mine'), { wrapper })

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.stats).toBeUndefined()
  })

  it('sends no request when enabled is false', () => {
    statsAnswer([])
    const { result } = renderHook(() => useTaskStats('mine', { enabled: false }), { wrapper })

    expect(mockedList).not.toHaveBeenCalled()
    expect(result.current).toEqual({ stats: undefined, total: undefined, capped: false, isError: false })
  })
})

describe('useTaskCounts', () => {
  const totals = { mine: 7, created: '3', all: 20 } as const
  const byScope = () =>
    answer((p) => page([], totals[p.filter as keyof typeof totals]))

  it('requests limit 1 only for inactive scopes, takes the active total as given, and reads approvals', async () => {
    byScope()
    mockedApprovals.mockResolvedValue([{ id: 'w1' }, { id: 'w2' }] as WorkflowTask[])
    const { result } = renderHook(
      () => useTaskCounts({ active: 'mine', activeTotal: 41, scopes: ['mine', 'created'] }),
      { wrapper },
    )
    await waitFor(() => expect(result.current).toEqual({ mine: 41, created: 3, approvals: 2 }))

    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(mockedList).toHaveBeenCalledWith({ filter: 'created', limit: 1 })
    expect(mockedApprovals).toHaveBeenCalledWith({ status: 'pending' })
  })

  it('requests every task scope when approvals is active', async () => {
    byScope()
    mockedApprovals.mockResolvedValue([{ id: 'w1' }] as WorkflowTask[])
    const { result } = renderHook(
      () => useTaskCounts({ active: 'approvals', scopes: ['mine', 'created', 'all'] }),
      { wrapper },
    )
    await waitFor(() =>
      expect(result.current).toEqual({ mine: 7, created: 3, all: 20, approvals: 1 }),
    )

    expect(mockedList).toHaveBeenCalledTimes(3)
    for (const filter of ['mine', 'created', 'all'] as const) {
      expect(mockedList).toHaveBeenCalledWith({ filter, limit: 1 })
    }
  })

  it('leaves a count that is still loading out of the result, not 0', async () => {
    answer((p) =>
      p.filter === 'created' ? new Promise<TaskPage>(() => {}) : page([], 5),
    )
    const { result } = renderHook(
      () => useTaskCounts({ active: 'approvals', scopes: ['mine', 'created'] }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.mine).toBe(5))

    expect(result.current).not.toHaveProperty('created')
    expect('created' in result.current).toBe(false)
  })

  it('leaves the active count out until the page has a total', async () => {
    byScope()
    const { result } = renderHook(
      () => useTaskCounts({ active: 'mine', scopes: ['mine', 'created'] }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.created).toBe(3))

    expect('mine' in result.current).toBe(false)
  })

  it('shares the pending approvals cache entry with the approvals panel', async () => {
    byScope()
    mockedApprovals.mockResolvedValue([{ id: 'w1' }] as WorkflowTask[])
    const { result } = renderHook(
      () => useTaskCounts({ active: 'mine', activeTotal: 1, scopes: ['mine'] }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.approvals).toBe(1))

    expect(client.getQueryData(['workflow-tasks', 'pending'])).toEqual([{ id: 'w1' }])
  })
})
