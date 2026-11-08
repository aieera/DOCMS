// useWorkspaceMembers: its options are additive. Without them the hook is what the settings Members
// card has always used (the request carries no config and the query inherits the app's retry
// default). `suppressErrorToast` reaches the request alone, and a `retry` function reaches the
// query alone, so neither leaks into the other (the request config is axios's, the retry is react-query's).

import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const listWorkspaceMembers = vi.hoisted(() => vi.fn())

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  listWorkspaceMembers,
}))

import { useWorkspaceMembers } from '../useWorkspaces'

const MEMBER = { user_id: 'u-1', email: 'sam@example.com', role: 'admin', added_at: '2026-01-01T00:00:00Z' }

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

beforeEach(() => {
  // The app's own default (main.tsx) is one retry; the delay is cut so a test does not wait a second.
  client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0, gcTime: Infinity } } })
  listWorkspaceMembers.mockReset().mockResolvedValue([MEMBER])
})

describe('useWorkspaceMembers', () => {
  it('without options asks as it always did: no request config', async () => {
    const { result } = renderHook(() => useWorkspaceMembers('ws-1'), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([MEMBER]))
    expect(listWorkspaceMembers).toHaveBeenCalledWith('ws-1', undefined)
  })

  it('without options a failure is retried once, by the app default', async () => {
    listWorkspaceMembers.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => useWorkspaceMembers('ws-1'), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(listWorkspaceMembers).toHaveBeenCalledTimes(2)
  })

  it('passes suppressErrorToast to the request, and nothing else', async () => {
    const retry = vi.fn(() => false)
    const { result } = renderHook(() => useWorkspaceMembers('ws-1', { suppressErrorToast: true, retry }), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([MEMBER]))
    expect(listWorkspaceMembers).toHaveBeenCalledWith('ws-1', { suppressErrorToast: true })
  })

  it('sends no request config for a retry-only option', async () => {
    const { result } = renderHook(() => useWorkspaceMembers('ws-1', { retry: () => false }), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([MEMBER]))
    expect(listWorkspaceMembers).toHaveBeenCalledWith('ws-1', undefined)
  })

  it('lets its retry function decide', async () => {
    listWorkspaceMembers.mockRejectedValue(new Error('boom'))
    const retry = vi.fn(() => false)
    const { result } = renderHook(() => useWorkspaceMembers('ws-1', { retry }), { wrapper })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(listWorkspaceMembers).toHaveBeenCalledTimes(1)
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('shares one cache with every other reader of the key', async () => {
    const { result } = renderHook(() => useWorkspaceMembers('ws-1', { suppressErrorToast: true }), { wrapper })
    await waitFor(() => expect(result.current.data).toEqual([MEMBER]))
    expect(client.getQueryData(['workspace-members', 'ws-1'])).toEqual([MEMBER])
  })

  it('is switched off without a workspace', async () => {
    renderHook(() => useWorkspaceMembers(null, { suppressErrorToast: true }), { wrapper })
    expect(listWorkspaceMembers).not.toHaveBeenCalled()
  })
})
