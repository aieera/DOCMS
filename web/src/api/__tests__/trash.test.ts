// The trash write calls take an optional { suppressErrorToast } so a caller that
// reports its own result (a batched restore or purge) can stop the client's generic
// per-request toast, and raise one summary instead of one toast per row.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))

import { api } from '@/api/client'
import {
  cleanupEmptyFolders,
  clearFromMyTrash,
  emptyTrash,
  listEmptyFolders,
  purgeFolderFromTrash,
  purgeFromTrash,
  restoreFolderFromTrash,
  restoreFromTrash,
  restoreMyTrash,
} from '@/api/trash'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { items: [], count: 0, truncated: false } })
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: undefined })
  vi.mocked(api.delete).mockReset().mockResolvedValue({ data: { purged_folders: 0, purged_documents: 0, skipped: [] } })
})

describe('api/trash write calls', () => {
  it.each([
    ['restoreMyTrash', () => restoreMyTrash('d1', SILENT), 'post', '/trash/d1/restore'],
    ['restoreFromTrash', () => restoreFromTrash('d1', SILENT), 'post', '/admin/trash/d1/restore'],
    ['restoreFolderFromTrash', () => restoreFolderFromTrash('f1', SILENT), 'post', '/folders/f1/restore'],
  ] as const)('%s forwards the request config on its POST', async (_name, call, method, url) => {
    await call()
    expect(api[method]).toHaveBeenCalledWith(url, undefined, SILENT)
  })

  it.each([
    ['clearFromMyTrash', () => clearFromMyTrash('d1', SILENT), '/trash/d1'],
    ['purgeFromTrash', () => purgeFromTrash('d1', SILENT), '/admin/trash/d1'],
    ['purgeFolderFromTrash', () => purgeFolderFromTrash('f1', SILENT), '/admin/trash/folders/f1'],
    ['emptyTrash', () => emptyTrash(SILENT), '/admin/trash'],
  ] as const)('%s forwards the request config on its DELETE', async (_name, call, url) => {
    await call()
    expect(api.delete).toHaveBeenCalledWith(url, SILENT)
  })

  it('sends no config, so the client toasts as before, when the caller passes none', async () => {
    await restoreMyTrash('d1')
    await purgeFromTrash('d1')
    expect(api.post).toHaveBeenCalledWith('/trash/d1/restore', undefined, undefined)
    expect(api.delete).toHaveBeenCalledWith('/admin/trash/d1', undefined)
  })
})

// The empty-folder scan and cleanup (QA 2026-11-04, review I1/M2): the Workspaces page scans and
// cleans quietly, and both calls take the same age floor so the count the banner states is the
// set the cleanup removes.
describe('api/trash empty-folder calls', () => {
  it('listEmptyFolders sends the age floor as older_than_days, and the rest as request config', async () => {
    await listEmptyFolders(200, { suppressErrorToast: true, olderThanDays: 7 })
    expect(api.get).toHaveBeenCalledWith('/admin/folders/empty', {
      params: { limit: '200', older_than_days: '7' },
      suppressErrorToast: true,
    })
  })

  it('listEmptyFolders sends no age floor when none is asked for', async () => {
    await listEmptyFolders(50)
    expect(api.get).toHaveBeenCalledWith('/admin/folders/empty', { params: { limit: '50' } })
  })

  it('cleanupEmptyFolders sends the same age floor in its body and forwards the request config', async () => {
    await cleanupEmptyFolders(2000, { suppressErrorToast: true, olderThanDays: 7 })
    expect(api.post).toHaveBeenCalledWith('/admin/folders/cleanup', { max: 2000, older_than_days: 7 }, SILENT)
  })

  it('cleanupEmptyFolders keeps its old body and config when called bare', async () => {
    await cleanupEmptyFolders()
    expect(api.post).toHaveBeenCalledWith('/admin/folders/cleanup', { max: 2000 }, undefined)
  })
})
