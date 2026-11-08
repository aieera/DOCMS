import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  listUserDirectory: vi.fn(),
}))

import { listUserDirectory } from '@/api/auth'
import { usePeople } from '@/hooks/usePeople'
import { useAuthStore } from '@/store/authStore'

const mockedDirectory = vi.mocked(listUserDirectory)

const DIRECTORY = [
  { id: 'u-2', display_name: 'Ada Lovelace', email: 'ada@example.com' },
  { id: 'u-3', display_name: '', email: 'grace@example.com' },
]

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mockedDirectory.mockReset()
  mockedDirectory.mockResolvedValue(DIRECTORY)
  useAuthStore.setState({
    user: { id: 'u-1', email: 'me@example.com', role: 'owner', tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })
})
afterEach(() => {
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false })
})

describe('usePeople', () => {
  it('resolves names from the directory, the current user as You, the rest as Someone', async () => {
    client.setQueryData(['mention-search', ''], DIRECTORY)
    const { result } = renderHook(() => usePeople(['u-1', 'u-2', 'zz']), { wrapper })

    expect(result.current.nameOf('u-2')).toBe('Ada Lovelace')
    expect(result.current.nameOf('u-1')).toBe('You')
    expect(result.current.nameOf('zz')).toBe('Someone')
    expect(result.current.nameOf(undefined)).toBe('Someone')
  })

  it('falls back to the email when the display name is blank', () => {
    client.setQueryData(['mention-search', ''], DIRECTORY)
    const { result } = renderHook(() => usePeople(['u-3']), { wrapper })
    expect(result.current.nameOf('u-3')).toBe('grace@example.com')
  })

  it('has() is true for people it can name and false for ids it cannot', () => {
    client.setQueryData(['mention-search', ''], DIRECTORY)
    const { result } = renderHook(() => usePeople(['u-1', 'u-2', 'zz']), { wrapper })

    expect(result.current.has('u-2')).toBe(true)
    expect(result.current.has('u-1')).toBe(true)
    expect(result.current.has('zz')).toBe(false)
    expect(result.current.has(undefined)).toBe(false)
  })

  it('reuses a pre-seeded ["mention-search", ""] cache with no request', async () => {
    client.setQueryData(['mention-search', ''], DIRECTORY)
    const { result } = renderHook(() => usePeople(['u-2']), { wrapper })

    expect(result.current.ready).toBe(true)
    // Give a (wrongly) fired fetch the chance to start.
    await new Promise((r) => setTimeout(r, 20))
    expect(mockedDirectory).not.toHaveBeenCalled()
  })

  it('makes no request when there is nobody to resolve', async () => {
    const { result: none } = renderHook(() => usePeople([]), { wrapper })
    const { result: blanks } = renderHook(() => usePeople([undefined, undefined]), { wrapper })

    await new Promise((r) => setTimeout(r, 20))
    expect(mockedDirectory).not.toHaveBeenCalled()
    expect(none.current.ready).toBe(true)
    expect(blanks.current.ready).toBe(true)
    expect(none.current.nameOf('u-2')).toBe('Someone')
  })

  it('fetches the full directory once and becomes ready when it arrives', async () => {
    const { result } = renderHook(() => usePeople(['u-2']), { wrapper })

    expect(result.current.ready).toBe(false)
    expect(result.current.nameOf('u-2')).toBe('Someone')
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(mockedDirectory).toHaveBeenCalledTimes(1)
    expect(mockedDirectory).toHaveBeenCalledWith('')
    expect(result.current.nameOf('u-2')).toBe('Ada Lovelace')
  })

  it('settles as ready when the directory fails, so callers stop waiting', async () => {
    mockedDirectory.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => usePeople(['u-2']), { wrapper })

    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(result.current.nameOf('u-2')).toBe('Someone')
    expect(result.current.has('u-2')).toBe(false)
  })
})
