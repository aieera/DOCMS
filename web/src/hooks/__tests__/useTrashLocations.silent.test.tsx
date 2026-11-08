// The Trash table resolves up to 25 folder names (useTrashLocations). A name that cannot be read
// falls back to the workspace alone, silently, so the lookups opt out of the client's own
// error toast: a folder the viewer has no access to must not raise "Access denied" on every
// trash action (and these entries refetch whenever documents change).
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'
import { useTrashLocations } from '@/hooks/useTrash'

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  server.use(http.get('*/api/v1/workspaces', () => HttpResponse.json({ workspaces: [{ id: 'ws-1', name: 'Legal' }] })))
})
afterEach(() => vi.restoreAllMocks())

describe('useTrashLocations: a folder it cannot read', () => {
  it.each([403, 404, 500])('a %i raises no toast and leaves the workspace name', async (status) => {
    const error = vi.spyOn(toast, 'error')
    let asked = 0
    server.use(
      http.get('*/api/v1/folders/fo-1', () => {
        asked++
        return HttpResponse.json({ message: 'nope' }, { status })
      }),
    )
    const place = { workspace_id: 'ws-1', folder_id: 'fo-1' }
    const { result } = renderHook(() => useTrashLocations([place]), { wrapper })

    await waitFor(() => expect(result.current(place).workspaceName).toBe('Legal'))
    await waitFor(() => expect(asked).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50)) // let the interceptor settle
    expect(result.current(place).folderName).toBeUndefined()
    expect(error).not.toHaveBeenCalled()
  })
})
