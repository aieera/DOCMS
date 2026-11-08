// useUpload — regression tests for BUG-C2 (rollback on failure) and
// BUG-C3 (folder-id consistency between createDocument + initiateUpload).
//
// We mock @/api/documents and @/api/upload directly rather than spinning
// up MSW handlers for every step of the 5-step flow — the contract we
// care about here is "the hook calls the right API in the right shape
// in the right order", not the wire format (which the api/* modules
// already test).

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

// --- mocks ------------------------------------------------------------

const createDocument = vi.fn()
const createVersion = vi.fn()
const deleteDocument = vi.fn()
const getDocument = vi.fn()
const initiateUpload = vi.fn()
const uploadToPresigned = vi.fn()
const completeUpload = vi.fn()
const getFolders = vi.fn()
const createFolder = vi.fn()
const sendFilingFeedback = vi.fn()

vi.mock('@/api/documents', () => ({
  // The name check lists the target folder: nothing there holds the name.
  getDocuments: async () => ({ documents: [] }),
  getDocument: (...args: unknown[]) => getDocument(...args),
  createDocument: (...args: unknown[]) => createDocument(...args),
  createVersion: (...args: unknown[]) => createVersion(...args),
  deleteDocument: (...args: unknown[]) => deleteDocument(...args),
}))
vi.mock('@/api/upload', () => ({
  initiateUpload: (...args: unknown[]) => initiateUpload(...args),
  uploadToPresigned: (...args: unknown[]) => uploadToPresigned(...args),
  completeUpload: (...args: unknown[]) => completeUpload(...args),
}))
vi.mock('@/api/workspaces', () => ({
  getFolders: (...args: unknown[]) => getFolders(...args),
  createFolder: (...args: unknown[]) => createFolder(...args),
}))
vi.mock('@/api/predictiveFiling', () => ({
  sendFilingFeedback: (...args: unknown[]) => sendFilingFeedback(...args),
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

// The hook reads from + writes to the upload store. The older tests don't care about the store
// contents, but the actions must be safe to call; the new-version tests read what was written.
const addUpload = vi.hoisted(() => vi.fn())
const updateProgress = vi.hoisted(() => vi.fn())
const setStatus = vi.hoisted(() => vi.fn())
vi.mock('@/store/uploadStore', () => ({
  useUploadStore: () => ({ addUpload, updateProgress, setStatus }),
}))

// The real hash, unless a test says otherwise (jsdom may or may not have crypto.subtle).
const sha256HexOfFile = vi.hoisted(() => vi.fn())
vi.mock('@/lib/hash', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/hash')>()
  sha256HexOfFile.mockImplementation(actual.sha256HexOfFile)
  return { ...actual, sha256HexOfFile: (...args: Parameters<typeof actual.sha256HexOfFile>) => sha256HexOfFile(...args) }
})

// Import AFTER the mocks are registered so the hook sees them.
import { useUpload, preflightFile } from '@/hooks/useUpload'

// The flow reports a failed link itself ("<file> — <reason>"), so the client's own toast is off (SD-08).
const QUIET = { suppressErrorToast: true }

function wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

beforeEach(() => {
  getDocument.mockReset()
  addUpload.mockReset()
  updateProgress.mockReset()
  setStatus.mockReset()
  createDocument.mockReset()
  createVersion.mockReset()
  deleteDocument.mockReset()
  initiateUpload.mockReset()
  uploadToPresigned.mockReset()
  completeUpload.mockReset()
  getFolders.mockReset()
  createFolder.mockReset()
  sendFilingFeedback.mockReset()
})

// --- preflightFile unit tests ----------------------------------------

describe('preflightFile', () => {
  it('returns null for a valid PDF', () => {
    const file = new File(['pdf content'], 'report.pdf', { type: 'application/pdf' })
    expect(preflightFile(file)).toBeNull()
  })

  it('rejects a file with a blocked MIME type', () => {
    const file = new File(['data'], 'setup.exe', { type: 'application/x-msdownload' })
    expect(preflightFile(file)).toMatch(/executable file types/i)
  })

  it('rejects a .ps1 script even when the MIME type is blank', () => {
    const file = new File([''], 'deploy.ps1')
    expect(preflightFile(file)).toMatch(/\.ps1.*is not permitted/i)
  })

  it('rejects a .exe file regardless of declared MIME type', () => {
    const file = new File([''], 'trojan.exe', { type: 'application/octet-stream' })
    expect(preflightFile(file)).toMatch(/\.exe.*is not permitted/i)
  })

  it('rejects a file exceeding 5 GiB', () => {
    const oversized = { name: 'huge.iso', size: 6 * 1024 * 1024 * 1024, type: 'application/octet-stream' } as File
    expect(preflightFile(oversized)).toMatch(/5 GiB/i)
  })
})

// --- preflight integration: blocked files don't reach the server -----

describe('useUpload — preflight', () => {
  it('skips createDocument for a blocked MIME file', async () => {
    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([
        new File(['hack'], 'exploit.exe', { type: 'application/x-msdownload' }),
      ])
    })

    expect(createDocument).not.toHaveBeenCalled()
  })

  it('skips createDocument for a blocked extension when MIME is blank', async () => {
    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File([''], 'script.ps1')])
    })

    expect(createDocument).not.toHaveBeenCalled()
  })

  it('continues uploading the valid file in a mixed batch after skipping the blocked one', async () => {
    createDocument.mockResolvedValue({ id: 'doc-ok' })
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([
        new File(['bad'], 'bad.exe', { type: 'application/x-msdownload' }),
        new File(['ok'], 'report.pdf', { type: 'application/pdf' }),
      ])
    })

    // Only the valid file should reach the document-creation step
    expect(createDocument).toHaveBeenCalledTimes(1)
  })
})

// --- BUG-C3: folder-id consistency -----------------------------------

describe('useUpload — BUG-C3 folder_id consistency', () => {
  it('passes the SAME folder_id to createDocument and initiateUpload', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(initiateUpload).toHaveBeenCalledTimes(1)
    const createFolderArg = createDocument.mock.calls[0][0].folder_id
    const initiateFolderArg = initiateUpload.mock.calls[0][0].folder_id
    expect(createFolderArg).toBe('folder-A')
    expect(initiateFolderArg).toBe('folder-A')
    expect(createFolderArg).toBe(initiateFolderArg)
  })

  it('uses the resolved root folder when no folderId prop is supplied (no desync to undefined)', async () => {
    getFolders.mockResolvedValue([{ id: 'root-folder' }])
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(
      () => useUpload('ws-1'), // folderId omitted
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(createDocument).toHaveBeenCalled()
    expect(initiateUpload).toHaveBeenCalled()
    const createFolderArg = createDocument.mock.calls[0][0].folder_id
    const initiateFolderArg = initiateUpload.mock.calls[0][0].folder_id
    expect(createFolderArg).toBe('root-folder')
    expect(initiateFolderArg).toBe('root-folder')
  })
})

// --- BUG-C2: rollback on failure -------------------------------------

describe('useUpload — BUG-C2 rollback on failure', () => {
  // The SD-06 reorder moved createDocument to AFTER the transfer, so
  // failures in initiate/PUT/complete now leave nothing to roll back —
  // covered in the SD-06 describe below. What remains of BUG-C2 is the
  // window between createDocument and createVersion.
  it('does not create (and cannot leak) a document when the PUT fails', async () => {
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockRejectedValue(new Error('network'))

    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File(['x'], 'c.txt', { type: 'text/plain' })])
    })

    expect(createDocument).not.toHaveBeenCalled()
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('does NOT call deleteDocument when createDocument itself throws (nothing to roll back)', async () => {
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createDocument.mockRejectedValue(new Error('forbidden'))

    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File(['x'], 'd.txt', { type: 'text/plain' })])
    })

    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('surfaces the ORIGINAL upload error even when the cleanup delete also fails', async () => {
    const sonner = await import('sonner')
    const toastError = vi.mocked(sonner.toast.error)
    toastError.mockClear()

    initiateUpload.mockResolvedValue({
      upload_id: 'up-1',
      presigned_put_url: 'https://example.test/put',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createDocument.mockResolvedValue({ id: 'doc-4' })
    createVersion.mockRejectedValue(new Error('upload-original-error'))
    deleteDocument.mockRejectedValue(new Error('cleanup-also-broken'))

    const { result } = renderHook(
      () => useUpload('ws-1', 'folder-A'),
      { wrapper: wrap },
    )

    await act(async () => {
      await result.current.uploadFiles([new File(['x'], 'e.txt', { type: 'text/plain' })])
    })

    expect(deleteDocument).toHaveBeenCalled()
    // The toast should describe the upload failure, NOT the cleanup
    // failure — the user cares about why their upload didn't work.
    expect(toastError).toHaveBeenCalledTimes(1)
    const toastArg = String(toastError.mock.calls[0][0])
    expect(toastArg).toContain('upload-original-error')
    expect(toastArg).not.toContain('cleanup-also-broken')
  })
})

// --- SD-06: rejected uploads must leave nothing behind ----------------
//
// QA (2026-09-06): a zero-byte upload was refused with an error toast,
// but the file appeared in Trash — the document row was created before
// content validation ran and only soft-deleted afterwards. The flow now
// (a) rejects empty files client-side with human copy, and (b) creates
// the document row only AFTER the bytes are stored, so a refused upload
// has no row to roll back into Trash.

describe('preflightFile — empty files (SD-06)', () => {
  it('rejects a zero-byte file with human-readable copy', () => {
    const file = new File([], 'qa-zero-bytes.txt', { type: 'text/plain' })
    expect(preflightFile(file)).toMatch(/file is empty/i)
  })
})

describe('useUpload — no phantom rows on refused uploads (SD-06)', () => {
  it('creates no document row when initiate is refused', async () => {
    initiateUpload.mockRejectedValue(Object.assign(new Error('rejected'), {
      response: { data: { message: 'INVALID_ARGUMENT: must be > 0' } },
    }))

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['x'], 'a.txt', { type: 'text/plain' })])
    })

    expect(createDocument).not.toHaveBeenCalled()
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('creates the document row only after the bytes are stored', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    const order = (fn: ReturnType<typeof vi.fn>) => fn.mock.invocationCallOrder[0]
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(order(createDocument)).toBeGreaterThan(order(completeUpload))
    expect(order(createVersion)).toBeGreaterThan(order(createDocument))
  })

  it('asks the client not to raise its own toast for the document step, so a failure is one message', async () => {
    createDocument.mockRejectedValue(new Error('forbidden'))
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(createDocument.mock.calls[0][1]).toEqual(QUIET)
  })

  it('asks the client not to raise its own toast for the link step, so a failure is one message', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(createVersion).toHaveBeenCalledTimes(1)
    expect(createVersion.mock.calls[0][1]).toEqual(QUIET)
  })

  it('still rolls the document back if version linking fails after creation', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockRejectedValue(new Error('boom'))

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(deleteDocument).toHaveBeenCalledWith('doc-1')
  })

  // DEC-12 / M-1: storage initiate never returns an existing blob any
  // more. A stale or forged deduplicated/existing_blob_id must not skip
  // the PUT or link a blob the caller never uploaded.
  it('always PUTs and completes, ignoring deduplicated/existing_blob_id', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1', presigned_put_url: 'https://example.test/put',
      deduplicated: true, existing_blob_id: 'someone-elses-blob',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-1' })

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })

    expect(uploadToPresigned).toHaveBeenCalledTimes(1)
    expect(completeUpload).toHaveBeenCalledTimes(1)
    expect(createVersion).toHaveBeenCalledWith(expect.objectContaining({ content_blob_id: 'blob-1' }), QUIET)
  })

  it('fails (and links nothing) when complete returns no blob id', async () => {
    createDocument.mockResolvedValue({ id: 'doc-1' })
    initiateUpload.mockResolvedValue({
      upload_id: 'up-1', presigned_put_url: 'https://example.test/put', existing_blob_id: 'stale',
    })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({})

    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['hello'], 'a.txt', { type: 'text/plain' })])
    })
    expect(createVersion).not.toHaveBeenCalled()
    expect(createDocument).not.toHaveBeenCalled()
  })
})

// --- uploadVersion: a new version of a document that already exists ---------
//
// The explorer's "Upload new version" (details pane, row menu). The document is the target, so
// the upload goes to ITS workspace and folder, whatever the hook was built with; no document is
// ever created, and so none is ever deleted by a rollback.

// A file storage refuses after reading it: the row and the toast give the reason in product words,
// and no document appears.
describe('useUpload — content refused at complete', () => {
  const refused = () => ({
    response: { status: 400, data: { type: 'InvalidArgument', message: 'UPLOAD_EXECUTABLE: file content is an executable program' } },
  })

  async function upload() {
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    const { result } = renderHook(() => useUpload('ws-1', 'folder-A'), { wrapper: wrap })
    await act(async () => {
      await result.current.uploadFiles([new File(['MZ'], 'invoice.pdf', { type: 'application/pdf' })])
    })
    const sonner = await import('sonner')
    const calls = vi.mocked(sonner.toast.error).mock.calls
    return String(calls[calls.length - 1]?.[0])
  }

  it('says why a disguised program was blocked and creates nothing', async () => {
    completeUpload.mockRejectedValue(refused())
    const message = await upload()
    expect(createDocument).not.toHaveBeenCalled()
    expect(createVersion).not.toHaveBeenCalled()
    expect(message).toContain('it contains a program')
    expect(message).not.toMatch(/content_blob_id|UPLOAD_EXECUTABLE/)
  })

  it('never shows the internal field name when storage gives no blob', async () => {
    completeUpload.mockResolvedValue({ content_blob_id: '' })
    const message = await upload()
    expect(createDocument).not.toHaveBeenCalled()
    expect(message).toContain("couldn't be stored")
    expect(message).not.toContain('content_blob_id')
  })
})

describe('useUpload — uploadVersion', () => {
  const DOC = { id: 'd-1', workspace_id: 'ws-9', folder_id: 'folder-9', title: 'Contract.pdf' }
  const V2 = () => new File(['version two'], 'v2.pdf', { type: 'application/pdf' })

  let qc: QueryClient
  const sharedWrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const mountHook = (...args: Parameters<typeof useUpload>) => renderHook(() => useUpload(...args), { wrapper: sharedWrap })

  const happyPath = () => {
    getDocument.mockResolvedValue(DOC)
    initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
    uploadToPresigned.mockResolvedValue(undefined)
    completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
    createVersion.mockResolvedValue({ id: 'ver-2' })
  }

  const toastError = async () => {
    const sonner = await import('sonner')
    return vi.mocked(sonner.toast.error)
  }

  beforeEach(async () => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    ;(await toastError()).mockClear()
  })

  it('links the uploaded bytes to the document as a new version, named after the file', async () => {
    happyPath()
    const { result } = mountHook('ws-1', 'folder-A')
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })

    expect(createVersion).toHaveBeenCalledTimes(1)
    expect(createVersion).toHaveBeenCalledWith({ document_id: 'd-1', content_blob_id: 'blob-1', change_summary: 'v2.pdf' }, QUIET)
    expect(uploadToPresigned).toHaveBeenCalledWith('https://example.test/put', expect.any(File), expect.any(Function))
    expect(completeUpload).toHaveBeenCalledTimes(1)
    expect(completeUpload.mock.calls[0][0]).toBe('up-1')
  })

  it("uploads into the document's own workspace and folder, not the hook's", async () => {
    happyPath()
    const { result } = mountHook('ws-1', 'folder-A')
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })

    // The hook reports a failure itself, so the client's generic toast is switched off.
    expect(getDocument).toHaveBeenCalledWith('d-1', { suppressErrorToast: true })
    expect(initiateUpload).toHaveBeenCalledTimes(1)
    expect(initiateUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'v2.pdf',
        mime_type: 'application/pdf',
        size_bytes: 'version two'.length,
        workspace_id: 'ws-9',
        folder_id: 'folder-9',
      }),
    )
  })

  it('works from a hook built with no workspace at all', async () => {
    happyPath()
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    expect(createVersion).toHaveBeenCalledTimes(1)
    expect(initiateUpload).toHaveBeenCalledWith(expect.objectContaining({ workspace_id: 'ws-9' }))
  })

  it('never creates a document, and never deletes one', async () => {
    happyPath()
    const { result } = mountHook('ws-1', 'folder-A')
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    expect(createDocument).not.toHaveBeenCalled()
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('stores first, then links: the version is created only after the bytes are stored', async () => {
    happyPath()
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    const order = (fn: ReturnType<typeof vi.fn>) => fn.mock.invocationCallOrder[0]
    expect(order(initiateUpload)).toBeLessThan(order(uploadToPresigned))
    expect(order(uploadToPresigned)).toBeLessThan(order(completeUpload))
    expect(order(completeUpload)).toBeLessThan(order(createVersion))
  })

  it('sends the content hash to initiate and to complete when it can compute one', async () => {
    happyPath()
    sha256HexOfFile.mockResolvedValueOnce('abc123')
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    expect(initiateUpload).toHaveBeenCalledWith(expect.objectContaining({ sha256_hash: 'abc123' }))
    expect(completeUpload).toHaveBeenCalledWith('up-1', 'abc123')
  })

  it('sends no hash field when none could be computed', async () => {
    happyPath()
    sha256HexOfFile.mockResolvedValueOnce(null)
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    expect(initiateUpload.mock.calls[0][0]).not.toHaveProperty('sha256_hash')
    expect(completeUpload).toHaveBeenCalledWith('up-1', undefined)
  })

  it('shows an upload row that goes pending -> uploading -> completed, with progress', async () => {
    happyPath()
    uploadToPresigned.mockImplementation(async (_url: string, _file: File, onProgress?: (p: number) => void) => {
      onProgress?.(40)
      onProgress?.(100)
    })
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })

    expect(addUpload).toHaveBeenCalledTimes(1)
    const row = addUpload.mock.calls[0][0]
    expect(row).toMatchObject({ progress: 0, status: 'pending' })
    expect(row.file.name).toBe('v2.pdf')
    const id = row.id
    expect(updateProgress.mock.calls).toEqual([[id, 40], [id, 100]])
    expect(setStatus.mock.calls.map(([, status]) => status)).toEqual(['uploading', 'completed'])
    expect(setStatus.mock.calls.every(([rowId]) => rowId === id)).toBe(true)
  })

  it("refreshes the document's versions and detail, and every list that shows the document", async () => {
    happyPath()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify((filters as { queryKey: unknown[] }).queryKey))
    for (const key of [['versions', 'd-1'], ['document', 'd-1'], ['documents'], ['folders', 'ws-9']]) {
      expect(keys).toContain(JSON.stringify(key))
    }
  })

  it('reuses the document the page already has instead of fetching it again', async () => {
    happyPath()
    qc.setQueryData(['document', 'd-1'], { ...DOC, folder_id: 'cached-folder' })
    const { result } = mountHook()
    await act(async () => {
      await result.current.uploadVersion(V2(), 'd-1')
    })
    expect(getDocument).not.toHaveBeenCalled()
    expect(initiateUpload).toHaveBeenCalledWith(expect.objectContaining({ folder_id: 'cached-folder' }))
  })

  describe('refusals before anything is sent', () => {
    it('a zero-byte file never reaches the server', async () => {
      happyPath()
      const { result } = mountHook('ws-1', 'folder-A')
      await act(async () => {
        await result.current.uploadVersion(new File([], 'empty.pdf', { type: 'application/pdf' }), 'd-1')
      })
      expect(initiateUpload).not.toHaveBeenCalled()
      expect(createVersion).not.toHaveBeenCalled()
      expect(addUpload).not.toHaveBeenCalled()
      const error = await toastError()
      expect(error).toHaveBeenCalledTimes(1)
      expect(String(error.mock.calls[0][0])).toMatch(/file is empty/i)
    })

    it.each([
      ['an executable type', new File(['x'], 'setup.exe', { type: 'application/x-msdownload' }), /executable file types/i],
      ['a blocked extension', new File(['x'], 'run.ps1'), /\.ps1.*is not permitted/i],
    ])('%s is refused with the reason', async (_name, file, reason) => {
      happyPath()
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(file, 'd-1')
      })
      expect(initiateUpload).not.toHaveBeenCalled()
      expect(createVersion).not.toHaveBeenCalled()
      expect(String((await toastError()).mock.calls[0][0])).toMatch(reason)
    })

    it('does not even look the document up for a refused file', async () => {
      happyPath()
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(new File([], 'empty.pdf'), 'd-1')
      })
      expect(getDocument).not.toHaveBeenCalled()
    })
  })

  describe('failures', () => {
    it('a document that cannot be read says why, and uploads nothing', async () => {
      happyPath()
      getDocument.mockRejectedValue({ response: { data: { message: 'Document not found' } } })
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(initiateUpload).not.toHaveBeenCalled()
      expect(addUpload).not.toHaveBeenCalled()
      expect(String((await toastError()).mock.calls[0][0])).toContain('Document not found')
    })

    it('a refused initiate marks the row failed with the reason and links nothing', async () => {
      happyPath()
      initiateUpload.mockRejectedValue({ response: { data: { message: 'Storage quota exceeded' } } })
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(uploadToPresigned).not.toHaveBeenCalled()
      expect(createVersion).not.toHaveBeenCalled()
      const last = setStatus.mock.calls[setStatus.mock.calls.length - 1]
      expect(last[1]).toBe('failed')
      expect(last[2]).toContain('Storage quota exceeded')
      expect(String((await toastError()).mock.calls[0][0])).toContain('Storage quota exceeded')
    })

    it('a failed PUT marks the row failed, links nothing, and deletes nothing', async () => {
      happyPath()
      uploadToPresigned.mockRejectedValue(new Error('network'))
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(completeUpload).not.toHaveBeenCalled()
      expect(createVersion).not.toHaveBeenCalled()
      expect(deleteDocument).not.toHaveBeenCalled()
      expect(setStatus.mock.calls[setStatus.mock.calls.length - 1].slice(1, 2)).toEqual(['failed'])
      expect(await toastError()).toHaveBeenCalledTimes(1)
    })

    it('a failed link marks the row failed and does NOT delete the document it was meant for', async () => {
      happyPath()
      createVersion.mockRejectedValue(new Error('boom'))
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(deleteDocument).not.toHaveBeenCalled()
      expect(setStatus.mock.calls[setStatus.mock.calls.length - 1].slice(1, 2)).toEqual(['failed'])
      expect(await toastError()).toHaveBeenCalledTimes(1)
    })

    it('refreshes nothing when the upload failed', async () => {
      happyPath()
      createVersion.mockRejectedValue(new Error('boom'))
      const invalidate = vi.spyOn(qc, 'invalidateQueries')
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(invalidate).not.toHaveBeenCalled()
    })

    it('fails when complete returns no blob id, linking nothing', async () => {
      happyPath()
      completeUpload.mockResolvedValue({})
      const { result } = mountHook()
      await act(async () => {
        await result.current.uploadVersion(V2(), 'd-1')
      })
      expect(createVersion).not.toHaveBeenCalled()
      expect(setStatus.mock.calls[setStatus.mock.calls.length - 1].slice(1, 2)).toEqual(['failed'])
    })

    it('never rejects: the caller has nothing to catch', async () => {
      happyPath()
      createVersion.mockRejectedValue(new Error('boom'))
      const { result } = mountHook()
      await expect(result.current.uploadVersion(V2(), 'd-1')).resolves.toBeUndefined()
    })
  })

  it('keeps its identity across renders so a pane can depend on it', () => {
    const { result, rerender } = mountHook('ws-1', 'folder-A')
    const first = result.current.uploadVersion
    rerender()
    expect(result.current.uploadVersion).toBe(first)
  })
})
