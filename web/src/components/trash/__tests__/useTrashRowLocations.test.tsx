// useTrashRowLocations - "where does Restore put this back?" for a Trash row.
// The page resolves it once per render and hands the answer to both the table
// and the restore toast. Document rows go through the workspaces and folders
// caches; a folder cohort that the workspaces cache cannot name falls back to
// the workspace name its own listing carries (PF-16).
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
import { useTrashRowLocations } from '@/components/trash/useTrashRowLocations'
import type { TrashRow } from '@/lib/trashRows'

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const docRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `doc:${id}`,
  kind: 'document',
  id,
  name: `doc-${id}`,
  workspaceId: 'ws-1',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

const folderRow = (id: string, extra: Partial<TrashRow> = {}): TrashRow => ({
  key: `folder:${id}`,
  kind: 'folder',
  id,
  name: `folder-${id}`,
  workspaceId: 'ws-9',
  legalHold: false,
  userCleared: false,
  restorable: true,
  isPrivate: false,
  mine: false,
  ...extra,
})

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.mocked(getWorkspaces).mockReset().mockResolvedValue([{ id: 'ws-1', name: 'Legal' }] as never)
  vi.mocked(getFolder).mockReset().mockResolvedValue({ id: 'fo-1', name: 'Contracts' } as never)
})

describe('useTrashRowLocations', () => {
  it('resolves a document row to its workspace and its parent folder', async () => {
    const rows = [docRow('d1', { folderId: 'fo-1' })]
    const { result } = renderHook(() => useTrashRowLocations(rows), { wrapper })

    await waitFor(() =>
      expect(result.current(rows[0])).toEqual({ workspaceName: 'Legal', folderName: 'Contracts' }),
    )
    expect(getFolder).toHaveBeenCalledWith('fo-1', { suppressErrorToast: true })
  })

  it('degrades a document row to nothing while the workspace is unknown', async () => {
    const rows = [docRow('d1', { workspaceId: 'ws-unknown' })]
    const { result } = renderHook(() => useTrashRowLocations(rows), { wrapper })
    await waitFor(() => expect(getWorkspaces).toHaveBeenCalled())
    expect(result.current(rows[0])).toEqual({ workspaceName: undefined, folderName: undefined })
  })

  it('names a folder cohort by the workspace its own listing carries when the cache cannot', async () => {
    const rows = [folderRow('f1', { workspaceName: 'Archive' })]
    const { result } = renderHook(() => useTrashRowLocations(rows), { wrapper })
    await waitFor(() => expect(getWorkspaces).toHaveBeenCalled())

    // Never a parent folder: a cohort root is itself the folder.
    expect(result.current(rows[0])).toEqual({ workspaceName: 'Archive', folderName: undefined })
    expect(getFolder).not.toHaveBeenCalled()
  })

  it('prefers the workspaces cache over the listing’s name', async () => {
    const rows = [folderRow('f1', { workspaceId: 'ws-1', workspaceName: 'Stale name' })]
    const { result } = renderHook(() => useTrashRowLocations(rows), { wrapper })
    await waitFor(() => expect(result.current(rows[0]).workspaceName).toBe('Legal'))
  })

  it('does not hand a document row a workspace name from nowhere', async () => {
    // Only a folder cohort has a name of its own to fall back to.
    const rows = [docRow('d1', { workspaceId: 'ws-unknown', workspaceName: 'Should not be used' })]
    const { result } = renderHook(() => useTrashRowLocations(rows), { wrapper })
    await waitFor(() => expect(getWorkspaces).toHaveBeenCalled())
    expect(result.current(rows[0]).workspaceName).toBeUndefined()
  })

  it('looks each folder up once even when the rows array is rebuilt with the same rows', async () => {
    const make = () => [docRow('d1', { folderId: 'fo-1' }), docRow('d2', { folderId: 'fo-1' })]
    const { result, rerender } = renderHook(({ rows }) => useTrashRowLocations(rows), {
      wrapper,
      initialProps: { rows: make() },
    })
    await waitFor(() => expect(result.current(make()[0]).folderName).toBe('Contracts'))
    rerender({ rows: make() })
    rerender({ rows: make() })
    expect(getFolder).toHaveBeenCalledTimes(1)
  })
})
