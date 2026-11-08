// updateDocument and restoreVersion take an optional { suppressErrorToast } so a caller that reports
// the failure itself (the explorer pane's tags, description and version Restore) does not also get
// the client's generic toast. Without options the request is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { patch: vi.fn(), post: vi.fn() },
}))

import { api } from '@/api/client'
import { restoreVersion, updateDocument } from '@/api/documents'

beforeEach(() => {
  vi.mocked(api.patch).mockReset().mockResolvedValue({ data: { id: 'd1' } })
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: { ok: true } })
})

describe('updateDocument', () => {
  it('forwards the request config when given options', async () => {
    const SILENT = { suppressErrorToast: true }
    await expect(updateDocument('d1', { description: 'x' }, SILENT)).resolves.toEqual({ id: 'd1' })
    expect(api.patch).toHaveBeenCalledWith('/documents/d1', { description: 'x' }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await updateDocument('d1', { tags: ['a'] })
    expect(api.patch).toHaveBeenCalledWith('/documents/d1', { tags: ['a'] }, undefined)
  })
})

describe('restoreVersion', () => {
  it('forwards the request config when given options, with no body', async () => {
    const SILENT = { suppressErrorToast: true }
    await restoreVersion('d1', 'v1', SILENT)
    expect(api.post).toHaveBeenCalledWith('/documents/d1/versions/v1/restore', undefined, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await restoreVersion('d1', 'v1')
    expect(api.post).toHaveBeenCalledWith('/documents/d1/versions/v1/restore', undefined, undefined)
  })
})
