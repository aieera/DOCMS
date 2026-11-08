// useTrashLocations resolves "where does Restore put this back?" from a
// workspace id and a folder id. The Trash table's rows are camelCase TrashRow
// values, so the hook takes anything with { workspace_id, folder_id? }: a raw
// TrashEntry still fits, and a caller maps its rows once.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getWorkspaces: vi.fn(),
  getFolder: vi.fn(),
}))

import { getFolder, getWorkspaces } from '@/api/workspaces'
import type { TrashEntry } from '@/api/trash'
import { useTrashLocations } from '@/hooks/useTrash'

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.mocked(getWorkspaces).mockReset().mockResolvedValue([{ id: 'ws-1', name: 'Legal' }] as never)
  vi.mocked(getFolder).mockReset().mockResolvedValue({ id: 'fo-1', name: 'Contracts' } as never)
})

describe('useTrashLocations', () => {
  it('resolves the workspace and the folder for plain { workspace_id, folder_id } places', async () => {
    const places = [{ workspace_id: 'ws-1', folder_id: 'fo-1' }]
    const { result } = renderHook(() => useTrashLocations(places), { wrapper })

    await waitFor(() =>
      expect(result.current({ workspace_id: 'ws-1', folder_id: 'fo-1' })).toEqual({
        workspaceName: 'Legal',
        folderName: 'Contracts',
      }),
    )
    expect(getFolder).toHaveBeenCalledWith('fo-1', { suppressErrorToast: true })
  })

  it('still takes TrashEntry values', async () => {
    const entry: TrashEntry = {
      id: 'd1',
      title: 'Q3',
      workspace_id: 'ws-1',
      folder_id: 'fo-1',
      total_size_bytes: 1,
      lifecycle_state: 'active',
    }
    const { result } = renderHook(() => useTrashLocations([entry]), { wrapper })

    await waitFor(() => expect(result.current(entry).folderName).toBe('Contracts'))
  })

  // Review M5: a document at a workspace's root lives in its auto-created "Root" folder, which the
  // explorer never shows as a folder. "Legal › Root" named a place nobody sees; it reads "Legal".
  it('names no folder for the workspace root folder (the parentless "Root")', async () => {
    vi.mocked(getFolder).mockImplementation(async (id: string) =>
      (id === 'root'
        ? { id: 'root', name: 'Root', workspace_id: 'ws-1', depth: 0 }
        : { id, name: 'Root', workspace_id: 'ws-1', parent_folder_id: 'fo-1', depth: 1 }) as never,
    )
    const places = [{ workspace_id: 'ws-1', folder_id: 'root' }, { workspace_id: 'ws-1', folder_id: 'nested' }]
    const { result } = renderHook(() => useTrashLocations(places), { wrapper })

    // A folder a user named "Root" inside another folder is a real folder: it keeps its name.
    await waitFor(() => expect(result.current(places[1]).folderName).toBe('Root'))
    expect(result.current(places[0])).toEqual({ workspaceName: 'Legal', folderName: undefined })
  })

  it('degrades to the workspace alone for a place without a folder, and to nothing for an unknown one', async () => {
    const { result } = renderHook(() => useTrashLocations([{ workspace_id: 'ws-1' }]), { wrapper })

    await waitFor(() => expect(result.current({ workspace_id: 'ws-1' }).workspaceName).toBe('Legal'))
    expect(result.current({ workspace_id: 'ws-1' }).folderName).toBeUndefined()
    expect(result.current({ workspace_id: 'ws-404' })).toEqual({ workspaceName: undefined, folderName: undefined })
    expect(getFolder).not.toHaveBeenCalled()
  })
})
