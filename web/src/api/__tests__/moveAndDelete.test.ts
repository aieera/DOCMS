// moveDocument, updateFolder, deleteDocument, deleteFolder and createVersion take an optional
// { suppressErrorToast }, so a caller that runs them in a batch and reports one summary itself
// (the move dialog, the explorer's move and delete, the upload flow) does not also get one generic
// toast per failed request. Without options the calls are unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

import { api } from '@/api/client'
import { createNote, createVersion, deleteDocument, getDownloadURL, getVersions, moveDocument } from '@/api/documents'
import { createFolder, deleteFolder, updateFolder } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: [] })
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: { id: 'd1' } })
  vi.mocked(api.patch).mockReset().mockResolvedValue({ data: { id: 'f1' } })
  vi.mocked(api.delete).mockReset().mockResolvedValue({ data: undefined })
})

describe('moveDocument', () => {
  it('forwards the request config when given options', async () => {
    await expect(moveDocument('d1', 'f9', SILENT)).resolves.toEqual({ id: 'd1' })
    expect(api.post).toHaveBeenCalledWith('/documents/d1/move', { target_folder_id: 'f9' }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await moveDocument('d1', 'f9')
    expect(api.post).toHaveBeenCalledWith('/documents/d1/move', { target_folder_id: 'f9' }, undefined)
  })
})

describe('updateFolder', () => {
  it('forwards the request config when given options', async () => {
    await expect(updateFolder('f1', { new_parent_folder_id: 'f9' }, SILENT)).resolves.toEqual({ id: 'f1' })
    expect(api.patch).toHaveBeenCalledWith('/folders/f1', { new_parent_folder_id: 'f9' }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await updateFolder('f1', { name: 'New' })
    expect(api.patch).toHaveBeenCalledWith('/folders/f1', { name: 'New' }, undefined)
  })
})

describe('deleteDocument', () => {
  it('forwards the request config when given options', async () => {
    await deleteDocument('d1', SILENT)
    expect(api.delete).toHaveBeenCalledWith('/documents/d1', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await deleteDocument('d1')
    expect(api.delete).toHaveBeenCalledWith('/documents/d1', undefined)
  })
})

describe('deleteFolder', () => {
  it('forwards the request config when given options', async () => {
    await deleteFolder('f1', SILENT)
    expect(api.delete).toHaveBeenCalledWith('/folders/f1', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await deleteFolder('f1')
    expect(api.delete).toHaveBeenCalledWith('/folders/f1', undefined)
  })
})

describe('createVersion', () => {
  const input = { document_id: 'd1', content_blob_id: 'b1', change_summary: 'v2.pdf' }
  const body = { content_blob_id: 'b1', change_summary: 'v2.pdf' }

  it('forwards the request config when given options', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { id: 'ver-2' } })
    await expect(createVersion(input, SILENT)).resolves.toEqual({ id: 'ver-2' })
    expect(api.post).toHaveBeenCalledWith('/documents/d1/versions', body, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await createVersion(input)
    expect(api.post).toHaveBeenCalledWith('/documents/d1/versions', body, undefined)
  })
})

// The explorer's single actions and its downloads report their own failures, so they opt out of the
// client's generic toast the same way.
describe('createFolder', () => {
  it('forwards the request config when given options', async () => {
    await createFolder('ws-1', 'NDAs', 'f-1', 'private', SILENT)
    expect(api.post).toHaveBeenCalledWith(
      '/workspaces/ws-1/folders',
      { name: 'NDAs', parent_folder_id: 'f-1', visibility: 'private' },
      SILENT,
    )
  })

  it('passes no request config when called without options', async () => {
    await createFolder('ws-1', 'NDAs')
    expect(api.post).toHaveBeenCalledWith(
      '/workspaces/ws-1/folders',
      { name: 'NDAs', parent_folder_id: undefined, visibility: undefined },
      undefined,
    )
  })
})

describe('createNote', () => {
  const input = { workspace_id: 'ws-1', folder_id: 'f-1', doc_type: 'note' as const }

  it('forwards the request config when given options', async () => {
    await createNote(input, SILENT)
    expect(api.post).toHaveBeenCalledWith('/notes', input, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await createNote(input)
    expect(api.post).toHaveBeenCalledWith('/notes', input, undefined)
  })
})

describe('getVersions and getDownloadURL', () => {
  it('forward the request config when given options', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { versions: [{ id: 'v-1' }], url: 'u' } })
    await getVersions('d1', SILENT)
    expect(api.get).toHaveBeenLastCalledWith('/documents/d1/versions', SILENT)
    await getDownloadURL('d1', 'v-1', SILENT)
    expect(api.get).toHaveBeenLastCalledWith('/storage/downloads/d1/v-1', SILENT)
  })

  it('pass no request config when called without options', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { versions: [], url: 'u' } })
    await getVersions('d1')
    expect(api.get).toHaveBeenLastCalledWith('/documents/d1/versions', undefined)
    await getDownloadURL('d1', 'v-1')
    expect(api.get).toHaveBeenLastCalledWith('/storage/downloads/d1/v-1', undefined)
  })
})
