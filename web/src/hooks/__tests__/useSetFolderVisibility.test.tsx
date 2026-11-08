// A folder whose visibility cannot be changed is reported once. useSetFolderVisibility's default toast
// (the server's reason, else a translated fallback) is the message, so the request opts out of the
// client's own toast: before, a 400, 403 or 5xx raised both. Everything below runs the real client and
// its response interceptor against a mock server, with sonner replaced so every toast is counted.
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => sonner)

import { server } from '@/test/mocks/server'
import { useSetFolderVisibility } from '@/hooks/useFolders'

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  sonner.toast.error.mockClear()
  sonner.toast.success.mockClear()
})

/** Lets the interceptor, which settles after the rejection reaches the caller, finish before anything is counted. */
const settle = () => new Promise((r) => setTimeout(r, 50))

const reject = (status: number, body: unknown) =>
  server.use(http.post('*/api/v1/folders/f1/visibility', () => HttpResponse.json(body as Record<string, unknown>, { status })))

describe('useSetFolderVisibility: a change that fails', () => {
  it.each([400, 403, 500])('a %i raises exactly one toast, with the server\'s reason', async (status) => {
    reject(status, { message: 'Folder is locked' })
    const onChanged = vi.fn()
    const { result } = renderHook(() => useSetFolderVisibility({ onChanged }), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ folderId: 'f1', visibility: 'private' }).catch(() => undefined)
    })
    await settle()
    expect(sonner.toast.error).toHaveBeenCalledTimes(1)
    expect(sonner.toast.error).toHaveBeenCalledWith('Folder is locked')
    expect(sonner.toast.success).not.toHaveBeenCalled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('says it in the translated fallback when the server gives no reason', async () => {
    reject(500, {})
    const { result } = renderHook(() => useSetFolderVisibility(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ folderId: 'f1', visibility: 'private' }).catch(() => undefined)
    })
    await settle()
    expect(sonner.toast.error).toHaveBeenCalledTimes(1)
    expect(sonner.toast.error).toHaveBeenCalledWith("Couldn't change the folder's visibility")
  })
})

describe('useSetFolderVisibility: a change that succeeds', () => {
  it('posts the visibility, refreshes the folder lists and the folder, and reports the new visibility to onChanged', async () => {
    let body: unknown
    server.use(
      http.post('*/api/v1/folders/f1/visibility', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 'f1', visibility: 'shared' })
      }),
    )
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const onChanged = vi.fn()
    const { result } = renderHook(() => useSetFolderVisibility({ onChanged }), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ folderId: 'f1', visibility: 'shared' })
    })
    expect(body).toEqual({ visibility: 'shared' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folder', 'f1'] })
    expect(onChanged).toHaveBeenCalledWith('shared')
    expect(sonner.toast.error).not.toHaveBeenCalled()
  })

  it('reports it even when the component that asked is gone by the time the server answers', async () => {
    let answer!: () => void
    const answered = new Promise<void>((r) => (answer = r))
    server.use(
      http.post('*/api/v1/folders/f1/visibility', async () => {
        await answered
        return HttpResponse.json({ id: 'f1', visibility: 'private' })
      }),
    )
    const onChanged = vi.fn()
    const { result, unmount } = renderHook(() => useSetFolderVisibility({ onChanged }), { wrapper })

    act(() => {
      result.current.mutate({ folderId: 'f1', visibility: 'private' })
    })
    unmount()
    answer()
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('private'))
  })
})
