// useUpload when the file's name is already taken in the target folder (QA 2026-11-04 #13): the
// user chooses between a new version of the existing document, a second document with a numbered
// name, and skipping. The byte-level flow is covered by useUpload.test.tsx; these tests mock the
// same seams and read what the hook asks, and what it then creates.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { isolate } from '@/lib/bidi'

const createDocument = vi.hoisted(() => vi.fn())
const createVersion = vi.hoisted(() => vi.fn())
const deleteDocument = vi.hoisted(() => vi.fn())
const findDuplicateDocuments = vi.hoisted(() => vi.fn())
const initiateUpload = vi.hoisted(() => vi.fn())
const uploadToPresigned = vi.hoisted(() => vi.fn())
const completeUpload = vi.hoisted(() => vi.fn())
const getFolders = vi.hoisted(() => vi.fn())
const createFolder = vi.hoisted(() => vi.fn())
const findNameConflict = vi.hoisted(() => vi.fn())
const sha256HexOfFile = vi.hoisted(() => vi.fn())
const requestDuplicateDecision = vi.hoisted(() => vi.fn())
const requestNameConflictDecision = vi.hoisted(() => vi.fn())
const addUpload = vi.hoisted(() => vi.fn())
const setStatus = vi.hoisted(() => vi.fn())
const removeUpload = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('@/api/documents', () => ({
  getDocument: vi.fn(),
  createDocument: (...a: unknown[]) => createDocument(...a),
  createVersion: (...a: unknown[]) => createVersion(...a),
  deleteDocument: (...a: unknown[]) => deleteDocument(...a),
  findDuplicateDocuments: (...a: unknown[]) => findDuplicateDocuments(...a),
}))
vi.mock('@/hooks/uploadConflicts', () => ({ findNameConflict: (...a: unknown[]) => findNameConflict(...a) }))
vi.mock('@/api/upload', () => ({
  initiateUpload: (...a: unknown[]) => initiateUpload(...a),
  uploadToPresigned: (...a: unknown[]) => uploadToPresigned(...a),
  completeUpload: (...a: unknown[]) => completeUpload(...a),
}))
vi.mock('@/api/workspaces', () => ({
  getFolders: (...a: unknown[]) => getFolders(...a),
  createFolder: (...a: unknown[]) => createFolder(...a),
}))
vi.mock('@/api/predictiveFiling', () => ({ sendFilingFeedback: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/store/uploadStore', () => ({
  useUploadStore: () => ({
    addUpload,
    updateProgress: vi.fn(),
    setStatus,
    removeUpload,
    requestDuplicateDecision,
    requestNameConflictDecision,
  }),
}))
vi.mock('@/lib/hash', () => ({ sha256HexOfFile: (...a: unknown[]) => sha256HexOfFile(...a) }))

import { useUpload } from '@/hooks/useUpload'
import { shortFileName } from '@/lib/uploadNames'

const QUIET = { suppressErrorToast: true }

let qc: QueryClient
function wrap({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

const pdf = (name = 'report.pdf') => new File(['hello'], name, { type: 'application/pdf' })

const CONFLICT = {
  existing: { document_id: 'doc-old', title: 'report.pdf', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z' },
  suggestedName: 'report (2).pdf',
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const m of [createDocument, createVersion, deleteDocument, findDuplicateDocuments, initiateUpload,
    uploadToPresigned, completeUpload, getFolders, createFolder, findNameConflict, sha256HexOfFile,
    requestDuplicateDecision, requestNameConflictDecision]) m.mockReset()
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  sha256HexOfFile.mockResolvedValue('sha-1')
  findNameConflict.mockResolvedValue(null)
  findDuplicateDocuments.mockResolvedValue([])
  initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
  uploadToPresigned.mockResolvedValue(undefined)
  completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
  createDocument.mockResolvedValue({ id: 'doc-new' })
  createVersion.mockResolvedValue({})
})

async function upload(files: File[], decisions?: Parameters<ReturnType<typeof useUpload>['uploadFiles']>[1]) {
  const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
  const onComplete = vi.fn()
  await act(async () => { await result.current.uploadFiles(files, decisions, onComplete) })
  return { onComplete }
}

describe('useUpload: no name conflict', () => {
  it('checks the target folder for the name, and uploads as before when it is free', async () => {
    await upload([pdf()])
    expect(findNameConflict).toHaveBeenCalledWith('ws-1', 'folder-A', 'report.pdf')
    expect(requestNameConflictDecision).not.toHaveBeenCalled()
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ workspace_id: 'ws-1', folder_id: 'folder-A', title: 'report.pdf' }),
      QUIET,
    )
    expect(createVersion).toHaveBeenCalledWith(
      { document_id: 'doc-new', content_blob_id: 'blob-1', change_summary: 'initial' },
      QUIET,
    )
    expect(toast.success).toHaveBeenCalledWith(`${isolate('report.pdf')} uploaded`)
  })

  it('still asks the old content question when the bytes exist elsewhere', async () => {
    findDuplicateDocuments.mockResolvedValue([{ document_id: 'other', title: 'copy.pdf' }])
    requestDuplicateDecision.mockResolvedValue(false)
    await upload([pdf()])
    expect(requestDuplicateDecision).toHaveBeenCalledTimes(1)
    expect(requestNameConflictDecision).not.toHaveBeenCalled()
    expect(initiateUpload).not.toHaveBeenCalled()
  })

  // A failed lookup is "no check", never a reason to block the upload.
  it('uploads when the folder cannot be listed', async () => {
    findNameConflict.mockRejectedValue(new Error('boom'))
    await upload([pdf()])
    expect(requestNameConflictDecision).not.toHaveBeenCalled()
    expect(createDocument).toHaveBeenCalledTimes(1)
  })

  it('checks the folder the file will really land in (an accepted filing suggestion wins)', async () => {
    await upload([pdf()], [
      {
        folderAccepted: true,
        finalFolderId: 'folder-AI',
        finalTags: [],
      } as never,
    ])
    expect(findNameConflict).toHaveBeenCalledWith('ws-1', 'folder-AI', 'report.pdf')
  })
})

describe('useUpload: the name is taken', () => {
  beforeEach(() => {
    findNameConflict.mockResolvedValue(CONFLICT)
  })

  it('asks what to do, naming the existing document and the name a copy would get', async () => {
    requestNameConflictDecision.mockResolvedValue('skip')
    await upload([pdf()])
    expect(requestNameConflictDecision).toHaveBeenCalledWith('report.pdf', {
      existing: CONFLICT.existing,
      suggestedName: 'report (2).pdf',
      sameContent: false,
    })
  })

  it('says the content is identical when the existing document is among the SHA-256 matches', async () => {
    findDuplicateDocuments.mockResolvedValue([{ document_id: 'doc-old', title: 'report.pdf' }])
    requestNameConflictDecision.mockResolvedValue('skip')
    await upload([pdf()])
    expect(findDuplicateDocuments).toHaveBeenCalledWith('sha-1', 'ws-1')
    expect(requestNameConflictDecision).toHaveBeenCalledWith(
      'report.pdf',
      expect.objectContaining({ sameContent: true }),
    )
  })

  it('asks one question, not two, when the bytes exist as well', async () => {
    findDuplicateDocuments.mockResolvedValue([{ document_id: 'someone-else', title: 'copy.pdf' }])
    requestNameConflictDecision.mockResolvedValue('skip')
    await upload([pdf()])
    expect(requestDuplicateDecision).not.toHaveBeenCalled()
    expect(requestNameConflictDecision).toHaveBeenCalledWith('report.pdf', expect.objectContaining({ sameContent: false }))
  })

  it('does not hash-check when there is no hash (insecure context, huge file)', async () => {
    sha256HexOfFile.mockResolvedValue(null)
    requestNameConflictDecision.mockResolvedValue('skip')
    await upload([pdf()])
    expect(findDuplicateDocuments).not.toHaveBeenCalled()
    expect(requestNameConflictDecision).toHaveBeenCalledWith('report.pdf', expect.objectContaining({ sameContent: false }))
  })

  describe('Skip', () => {
    it('uploads nothing, marks the row skipped and says so', async () => {
      requestNameConflictDecision.mockResolvedValue('skip')
      await upload([pdf()])
      expect(initiateUpload).not.toHaveBeenCalled()
      expect(createDocument).not.toHaveBeenCalled()
      expect(createVersion).not.toHaveBeenCalled()
      expect(setStatus).toHaveBeenLastCalledWith(expect.any(String), 'skipped')
      expect(removeUpload).not.toHaveBeenCalled()
      expect(toast.info).toHaveBeenCalledWith(`${isolate('report.pdf')} — skipped (duplicate)`)
    })

    // QA 2026-11-07: a 255-character name filled the toast with seven lines of it.
    it('shortens a very long name in the toast', async () => {
      const long = `qa_${'a'.repeat(248)}.txt`
      requestNameConflictDecision.mockResolvedValue('skip')
      await upload([pdf(long)])
      expect(toast.info).toHaveBeenCalledWith(`${isolate(shortFileName(long))} — skipped (duplicate)`)
    })

    it('goes on to the next file of the batch', async () => {
      requestNameConflictDecision.mockResolvedValueOnce('skip')
      findNameConflict.mockResolvedValueOnce(CONFLICT).mockResolvedValueOnce(null)
      await upload([pdf('report.pdf'), pdf('other.pdf')])
      expect(createDocument).toHaveBeenCalledTimes(1)
      expect(createDocument).toHaveBeenCalledWith(expect.objectContaining({ title: 'other.pdf' }), QUIET)
    })
  })

  describe('Upload as new version', () => {
    beforeEach(() => requestNameConflictDecision.mockResolvedValue('new_version'))

    it('stores the bytes and adds them as a version of the existing document, creating no document', async () => {
      const { onComplete } = await upload([pdf()])
      expect(initiateUpload).toHaveBeenCalledWith(
        expect.objectContaining({ filename: 'report.pdf', workspace_id: 'ws-1', folder_id: 'folder-A', sha256_hash: 'sha-1' }),
      )
      expect(createDocument).not.toHaveBeenCalled()
      expect(createVersion).toHaveBeenCalledWith(
        { document_id: 'doc-old', content_blob_id: 'blob-1', change_summary: 'report.pdf' },
        QUIET,
      )
      expect(setStatus).toHaveBeenCalledWith(expect.any(String), 'completed')
      expect(toast.success).toHaveBeenCalledWith(`${isolate('report.pdf')} — added as a new version`)
      // The enrichment queue is for new documents.
      expect(onComplete).not.toHaveBeenCalled()
    })

    it('refreshes the existing document\'s versions and card, and the lists', async () => {
      const spy = vi.spyOn(qc, 'invalidateQueries')
      await upload([pdf()])
      const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey))
      expect(keys).toContain(JSON.stringify(['versions', 'doc-old']))
      expect(keys).toContain(JSON.stringify(['document', 'doc-old']))
      expect(keys).toContain(JSON.stringify(['documents']))
    })

    it('on a failure deletes nothing (no document was created) and reports it', async () => {
      createVersion.mockRejectedValue(new Error('conflict'))
      await upload([pdf()])
      expect(deleteDocument).not.toHaveBeenCalled()
      expect(setStatus).toHaveBeenCalledWith(expect.any(String), 'failed', 'conflict')
      expect(toast.error).toHaveBeenCalledWith(`${isolate('report.pdf')} — conflict`)
    })
  })

  describe('Keep both', () => {
    beforeEach(() => requestNameConflictDecision.mockResolvedValue('keep_both'))

    it('creates a second document titled with the numbered name, and says so', async () => {
      const { onComplete } = await upload([pdf()])
      expect(createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ workspace_id: 'ws-1', folder_id: 'folder-A', title: 'report (2).pdf' }),
        QUIET,
      )
      expect(createVersion).toHaveBeenCalledWith(
        { document_id: 'doc-new', content_blob_id: 'blob-1', change_summary: 'initial' },
        QUIET,
      )
      expect(toast.success).toHaveBeenCalledWith(
        `${isolate('report.pdf')} — uploaded as “${isolate('report (2).pdf')}”`,
      )
      expect(onComplete).toHaveBeenCalledWith(expect.any(File), 'doc-new')
    })

    it('rolls the new document back if linking the bytes fails, as every upload does', async () => {
      createVersion.mockRejectedValue(new Error('boom'))
      await upload([pdf()])
      expect(deleteDocument).toHaveBeenCalledWith('doc-new')
    })
  })
})
