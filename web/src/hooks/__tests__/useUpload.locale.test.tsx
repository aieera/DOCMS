// useUpload's per-file toasts and its preflight refusals are sentences with a file name in them:
// they come from the catalogue, in the viewer's language, with the name isolated (a name in the
// other script must not reorder the sentence around it). The flow itself is covered by
// useUpload.test.tsx; these tests mock the same seams and read only the words.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import i18n from 'i18next'

import arCommon from '../../../public/locales/ar/common.json'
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
const sha256HexOfFile = vi.hoisted(() => vi.fn())
const requestDuplicateDecision = vi.hoisted(() => vi.fn())
const setStatus = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))

vi.mock('@/api/documents', () => ({
  // The name check lists the target folder: nothing there holds the name.
  getDocuments: async () => ({ documents: [] }),
  getDocument: vi.fn(),
  createDocument: (...a: unknown[]) => createDocument(...a),
  createVersion: (...a: unknown[]) => createVersion(...a),
  deleteDocument: (...a: unknown[]) => deleteDocument(...a),
  findDuplicateDocuments: (...a: unknown[]) => findDuplicateDocuments(...a),
}))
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
    addUpload: vi.fn(),
    updateProgress: vi.fn(),
    setStatus,
    requestDuplicateDecision,
  }),
}))
vi.mock('@/lib/hash', () => ({ sha256HexOfFile: (...a: unknown[]) => sha256HexOfFile(...a) }))

import { useUpload, preflightFile } from '@/hooks/useUpload'

function wrap({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

async function inArabic(run: () => Promise<void>) {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
  try {
    await run()
  } finally {
    await act(async () => { await i18n.changeLanguage('en') })
  }
}

const pdf = () => new File(['hello'], 'report.pdf', { type: 'application/pdf' })

function happyPath() {
  sha256HexOfFile.mockResolvedValue(null)
  initiateUpload.mockResolvedValue({ upload_id: 'up-1', presigned_put_url: 'https://example.test/put' })
  uploadToPresigned.mockResolvedValue(undefined)
  completeUpload.mockResolvedValue({ content_blob_id: 'blob-1' })
  createDocument.mockResolvedValue({ id: 'doc-1' })
  createVersion.mockResolvedValue({})
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const m of [createDocument, createVersion, deleteDocument, findDuplicateDocuments, initiateUpload,
    uploadToPresigned, completeUpload, getFolders, createFolder, sha256HexOfFile, requestDuplicateDecision]) m.mockReset()
})

async function upload(files: File[], target: { workspaceId?: string; folderId?: string } = { workspaceId: 'ws-1', folderId: 'folder-A' }) {
  const { result } = renderHook(() => useUpload(target.workspaceId, target.folderId), { wrapper: wrap })
  await act(async () => { await result.current.uploadFiles(files) })
}

describe('preflightFile: the refusal is a sentence in the viewer\'s language', () => {
  const oversized = { name: 'huge.iso', size: 6 * 1024 ** 3, type: 'application/octet-stream' } as File

  it('says it in English, byte for byte as before', () => {
    expect(preflightFile(oversized)).toBe('File size (6.0 GB) exceeds the 5 GiB upload limit')
    expect(preflightFile(new File(['x'], 'a.exe', { type: 'application/x-msdownload' }))).toBe('Executable file types are not permitted')
    expect(preflightFile(new File(['x'], 'run.ps1'))).toBe(`File extension "${isolate('.ps1')}" is not permitted`)
    expect(preflightFile(new File([''], 'empty.txt'))).toBe('This file is empty — pick a file with content.')
  })

  it('says it in Arabic', async () => {
    await inArabic(async () => {
      expect(preflightFile(oversized)).toBe('حجم الملف (6.0 ج.ب) يتجاوز حد الرفع البالغ 5 ج.ب')
      expect(preflightFile(new File(['x'], 'a.exe', { type: 'application/x-msdownload' }))).toBe('أنواع الملفات التنفيذية غير مسموح بها')
      expect(preflightFile(new File(['x'], 'run.ps1'))).toBe(`امتداد الملف «${isolate('.ps1')}» غير مسموح به`)
      expect(preflightFile(new File([''], 'empty.txt'))).toBe('هذا الملف فارغ — اختر ملفًا له محتوى.')
    })
  })
})

describe('useUpload: the per-file toasts, in English', () => {
  it('names the file that uploaded', async () => {
    happyPath()
    await upload([pdf()])
    expect(toast.success).toHaveBeenCalledWith(`${isolate('report.pdf')} uploaded`)
  })

  it('names the file and the reason when a refusal stops it before the server', async () => {
    await upload([new File(['x'], 'trojan.exe', { type: 'application/x-msdownload' })])
    expect(toast.error).toHaveBeenCalledWith(`${isolate('trojan.exe')} — Executable file types are not permitted`)
    expect(initiateUpload).not.toHaveBeenCalled()
  })

  it('names the file and the server\'s reason when the upload fails', async () => {
    happyPath()
    initiateUpload.mockRejectedValue(new Error('storage is down'))
    await upload([pdf()])
    expect(toast.error).toHaveBeenCalledWith(`${isolate('report.pdf')} — storage is down`)
  })

  it('says a skipped duplicate was skipped', async () => {
    happyPath()
    sha256HexOfFile.mockResolvedValue('abc')
    findDuplicateDocuments.mockResolvedValue([{ id: 'other' }])
    requestDuplicateDecision.mockResolvedValue(false)
    await upload([pdf()])
    expect(toast.info).toHaveBeenCalledWith(`${isolate('report.pdf')} — skipped (duplicate)`)
    expect(setStatus).toHaveBeenLastCalledWith(expect.any(String), 'skipped')
    expect(initiateUpload).not.toHaveBeenCalled()
  })

  it('asks for a workspace, and for a folder', async () => {
    await upload([pdf()], {})
    expect(toast.error).toHaveBeenLastCalledWith('Pick a workspace before uploading')

    getFolders.mockResolvedValue([{ id: 'f-1', name: 'Sub', parent_folder_id: 'root-x' }])
    await upload([pdf()], { workspaceId: 'ws-1' })
    expect(toast.error).toHaveBeenLastCalledWith('No folder available in this workspace — create one first or contact an admin.')
  })
})

describe('useUpload: the per-file toasts, in Arabic', () => {
  it('names the file that uploaded', async () => {
    await inArabic(async () => {
      happyPath()
      await upload([pdf()])
      expect(toast.success).toHaveBeenCalledWith(`تم رفع ${isolate('report.pdf')}`)
    })
  })

  it('names the file and the localised refusal', async () => {
    await inArabic(async () => {
      await upload([new File(['x'], 'trojan.exe', { type: 'application/x-msdownload' })])
      expect(toast.error).toHaveBeenCalledWith(`${isolate('trojan.exe')} — أنواع الملفات التنفيذية غير مسموح بها`)
    })
  })

  it('keeps the server\'s own reason after the file name when the upload fails', async () => {
    await inArabic(async () => {
      happyPath()
      initiateUpload.mockRejectedValue(new Error('storage is down'))
      await upload([pdf()])
      expect(toast.error).toHaveBeenCalledWith(`${isolate('report.pdf')} — storage is down`)
    })
  })

  it('says a skipped duplicate was skipped', async () => {
    await inArabic(async () => {
      happyPath()
      sha256HexOfFile.mockResolvedValue('abc')
      findDuplicateDocuments.mockResolvedValue([{ id: 'other' }])
      requestDuplicateDecision.mockResolvedValue(false)
      await upload([pdf()])
      expect(toast.info).toHaveBeenCalledWith(`${isolate('report.pdf')} — تم التخطي (مكرر)`)
    })
  })

  it('asks for a workspace, and for a folder', async () => {
    await inArabic(async () => {
      await upload([pdf()], {})
      expect(toast.error).toHaveBeenLastCalledWith('اختر مساحة عمل قبل الرفع')

      getFolders.mockResolvedValue([{ id: 'f-1', name: 'Sub', parent_folder_id: 'root-x' }])
      await upload([pdf()], { workspaceId: 'ws-1' })
      expect(toast.error).toHaveBeenLastCalledWith('لا يوجد مجلد متاح في مساحة العمل هذه — أنشئ مجلدًا أولًا أو تواصل مع المسؤول.')
    })
  })
})
