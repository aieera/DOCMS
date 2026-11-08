// getDocuments and getFolders take an optional { suppressErrorToast }, so the workspace explorer,
// which reports a list that failed to load itself (an error state, one toast, the tree's error
// row), does not also get the client's generic toast for the same request. Without options the
// request is exactly what it was for every other caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getDocuments } from '@/api/documents'
import { getFolders } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { documents: [], folders: [] } })
})

describe('getDocuments', () => {
  it('puts the option on the request config next to the params', async () => {
    await getDocuments('ws-1', { folder_id: 'f1' }, SILENT)
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/documents', { params: { folder_id: 'f1' }, suppressErrorToast: true })
  })

  it('sends only the params when called without options', async () => {
    await getDocuments('ws-1', { folder_id: 'f1' })
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/documents', { params: { folder_id: 'f1' } })
  })
})

describe('getFolders', () => {
  it('puts the option on the request config next to the parent', async () => {
    await getFolders('ws-1', 'p1', SILENT)
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/folders', { params: { parent_folder_id: 'p1' }, suppressErrorToast: true })
  })

  it('sends only the params when called without options', async () => {
    await getFolders('ws-1')
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/folders', { params: {} })
  })
})
