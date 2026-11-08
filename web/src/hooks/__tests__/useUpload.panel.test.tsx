// The upload panel's rows after a batch, on the real store and the real dialog handshake (QA
// 2026-11-07: "stays on Uploading 1 file after skips"). Whatever the answers, nothing is left
// counted as in progress once the batch is over.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  createDocument: vi.fn(),
  createVersion: vi.fn(),
  deleteDocument: vi.fn(),
  findDuplicateDocuments: vi.fn(),
  initiateUpload: vi.fn(),
  uploadToPresigned: vi.fn(),
  completeUpload: vi.fn(),
  findNameConflict: vi.fn(),
}))

vi.mock('@/api/documents', () => ({
  getDocument: vi.fn(),
  createDocument: api.createDocument,
  createVersion: api.createVersion,
  deleteDocument: api.deleteDocument,
  findDuplicateDocuments: api.findDuplicateDocuments,
}))
vi.mock('@/hooks/uploadConflicts', () => ({ findNameConflict: api.findNameConflict }))
vi.mock('@/api/upload', () => ({
  initiateUpload: api.initiateUpload,
  uploadToPresigned: api.uploadToPresigned,
  completeUpload: api.completeUpload,
}))
vi.mock('@/api/workspaces', () => ({ getFolders: vi.fn(), createFolder: vi.fn() }))
vi.mock('@/api/predictiveFiling', () => ({ sendFilingFeedback: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/hash', () => ({ sha256HexOfFile: () => Promise.resolve(null) }))

import { useUpload } from '@/hooks/useUpload'
import { useUploadStore, type NameConflictChoice } from '@/store/uploadStore'

const CONFLICT = {
  existing: { document_id: 'doc-old', title: 'taken.pdf' },
  suggestedName: 'taken (2).pdf',
}

const statuses = () => Array.from(useUploadStore.getState().uploads.values(), (u) => `${u.file.name}: ${u.status}`)
const file = (name: string) => new File(['hello'], name, { type: 'application/pdf' })

/** Uploads `names`, answering each name question in turn; `taken.*` names conflict. */
async function run(names: string[], answers: NameConflictChoice[]) {
  let client!: QueryClient
  const wrapper = ({ children }: { children: ReactNode }) => {
    client ??= new QueryClient()
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
  const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper })
  let done = false
  const batch = act(async () => {
    await result.current.uploadFiles(names.map(file))
    done = true
  })
  for (const answer of answers) {
    await waitFor(() => expect(useUploadStore.getState().duplicatePrompt).not.toBeNull())
    expect(statuses().some((s) => s.endsWith('waiting')), 'the file is waiting for the answer').toBe(true)
    act(() => useUploadStore.getState().resolveNameConflict(answer))
  }
  await batch
  expect(done).toBe(true)
}

beforeEach(() => {
  useUploadStore.getState().reset()
  for (const fn of Object.values(api)) fn.mockReset()
  api.findNameConflict.mockImplementation(async (_w: string, _f: string, name: string) => (name.startsWith('taken') ? CONFLICT : null))
  api.findDuplicateDocuments.mockResolvedValue([])
  api.initiateUpload.mockResolvedValue({ upload_id: 'u', presigned_put_url: 'https://example.test/put' })
  api.uploadToPresigned.mockResolvedValue(undefined)
  api.completeUpload.mockResolvedValue({ content_blob_id: 'blob' })
  api.createDocument.mockResolvedValue({ id: 'doc-new' })
  api.createVersion.mockResolvedValue({})
})

describe('the upload rows after a batch', () => {
  it('skip: the row stays, finished, as skipped', async () => {
    await run(['taken.pdf'], ['skip'])
    expect(statuses()).toEqual(['taken.pdf: skipped'])
  })

  it('skip all', async () => {
    await run(['taken.pdf', 'taken2.pdf'], ['skip', 'skip'])
    expect(statuses()).toEqual(['taken.pdf: skipped', 'taken2.pdf: skipped'])
  })

  it('keep both', async () => {
    await run(['taken.pdf'], ['keep_both'])
    expect(statuses()).toEqual(['taken.pdf: completed'])
  })

  it('new version', async () => {
    await run(['taken.pdf'], ['new_version'])
    expect(statuses()).toEqual(['taken.pdf: completed'])
  })

  it('a mixed batch', async () => {
    await run(['taken.pdf', 'free.pdf', 'taken2.pdf'], ['skip', 'keep_both'])
    expect(statuses()).toEqual(['taken.pdf: skipped', 'free.pdf: completed', 'taken2.pdf: completed'])
  })

  it('a refused version ends as failed, not in progress', async () => {
    api.createVersion.mockRejectedValue(new Error('refused'))
    await run(['taken.pdf'], ['new_version'])
    expect(statuses()).toEqual(['taken.pdf: failed'])
  })
})
