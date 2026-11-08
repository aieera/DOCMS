// setFolderVisibility takes an optional { suppressErrorToast }, so a caller that reports the failure
// itself (useSetFolderVisibility, whose toast carries the server's reason) does not also get the
// client's generic one. Without options the call is unchanged for any other caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { post: vi.fn() },
}))

import { api } from '@/api/client'
import { setFolderVisibility } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: { id: 'f1', visibility: 'private' } })
})

describe('setFolderVisibility', () => {
  it('posts the visibility, and carries suppressErrorToast in the request config when asked', async () => {
    await expect(setFolderVisibility('f1', 'private', SILENT)).resolves.toEqual({ id: 'f1', visibility: 'private' })
    expect(api.post).toHaveBeenCalledWith('/folders/f1/visibility', { visibility: 'private' }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await setFolderVisibility('f1', 'shared')
    expect(api.post).toHaveBeenCalledWith('/folders/f1/visibility', { visibility: 'shared' }, undefined)
  })
})
