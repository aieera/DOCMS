import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/tasks')>()),
  startTask: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  cancelTask: vi.fn(),
  deleteTask: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
// A stray sonner toast would mean useAppMutation's default onError ran too.
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

import { toast } from 'sonner'
import { cancelTask, completeTask, deleteTask, reopenTask, startTask } from '@/api/tasks'
import { useTaskActions } from '@/hooks/useTaskActions'
import { notify } from '@/lib/notify'

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const serverError = (status: number, data: unknown) => ({ response: { status, data } })

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  vi.clearAllMocks()
})

describe('useTaskActions', () => {
  it('complete() posts for the task and invalidates the tasks family', async () => {
    vi.mocked(completeTask).mockResolvedValue({} as never)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useTaskActions({ id: 't-1' }), { wrapper })

    await act(() => result.current.complete.mutateAsync())

    expect(completeTask).toHaveBeenCalledWith('t-1')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] })
    expect(notify.error).not.toHaveBeenCalled()
  })

  it.each([
    ['start', startTask],
    ['reopen', reopenTask],
    ['cancel', cancelTask],
    ['remove', deleteTask],
  ] as const)('%s() calls its endpoint for the task and invalidates', async (action, fn) => {
    vi.mocked(fn).mockResolvedValue(undefined as never)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useTaskActions({ id: 't-9' }), { wrapper })

    await act(() => result.current[action].mutateAsync())

    expect(fn).toHaveBeenCalledWith('t-9')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] })
  })

  it('a 409 with a server message raises that message, once', async () => {
    vi.mocked(completeTask).mockRejectedValue(
      serverError(409, { error: 'Task is already completed' }),
    )
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useTaskActions({ id: 't-1' }), { wrapper })

    act(() => result.current.complete.mutate())
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))

    expect(notify.error).toHaveBeenCalledWith('Task is already completed')
    expect(toast.error).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('without an error envelope raises the fallback copy', async () => {
    vi.mocked(deleteTask).mockRejectedValue(new Error('Network Error'))
    const { result } = renderHook(() => useTaskActions({ id: 't-1' }), { wrapper })

    act(() => result.current.remove.mutate())
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))

    expect(notify.error).toHaveBeenCalledWith('Could not update the task')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('exposes isPending on each action, shared by every reader of the one result', async () => {
    let finish: () => void = () => {}
    vi.mocked(startTask).mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve({} as never))),
    )
    const { result } = renderHook(() => useTaskActions({ id: 't-1' }), { wrapper })
    expect(result.current.start.isPending).toBe(false)

    act(() => result.current.start.mutate())
    await waitFor(() => expect(result.current.start.isPending).toBe(true))
    expect(result.current.complete.isPending).toBe(false)

    await act(async () => finish())
    await waitFor(() => expect(result.current.start.isPending).toBe(false))
  })
})
