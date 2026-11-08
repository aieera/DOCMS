// A folder that cannot be created is reported once. useCreateFolder's default toast (the server's
// reason) is the message, so the request opts out of the client's own toast for the statuses it
// would raise one for (400 with a detail, 403, 5xx): before, the page showed both. 409 and the
// other statuses the client stays quiet about were already single.
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'
import { useCreateFolder } from '@/hooks/useFolders'

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
})
afterEach(() => vi.restoreAllMocks())

describe('useCreateFolder: a folder that cannot be created', () => {
  it.each([400, 403, 409, 500])('a %i raises exactly one toast, with the server\'s reason', async (status) => {
    const error = vi.spyOn(toast, 'error')
    server.use(
      http.post('*/api/v1/workspaces/ws-1/folders', () =>
        HttpResponse.json({ message: 'Name already used here' }, { status }),
      ),
    )
    const { result } = renderHook(() => useCreateFolder(), { wrapper })

    await expect(result.current.mutateAsync({ workspaceId: 'ws-1', name: 'NDAs' })).rejects.toBeTruthy()
    await waitFor(() => expect(error).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50)) // let the interceptor settle
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls[0][0]).toBe('Name already used here')
  })

  it('a folder that is created raises no error toast and refreshes the folder lists', async () => {
    const error = vi.spyOn(toast, 'error')
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    server.use(
      http.post('*/api/v1/workspaces/ws-1/folders', () => HttpResponse.json({ id: 'f-new', name: 'NDAs' }, { status: 201 })),
    )
    const { result } = renderHook(() => useCreateFolder(), { wrapper })

    await expect(result.current.mutateAsync({ workspaceId: 'ws-1', name: 'NDAs' })).resolves.toMatchObject({ id: 'f-new' })
    expect(error).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['folders', 'ws-1'] })
  })
})
