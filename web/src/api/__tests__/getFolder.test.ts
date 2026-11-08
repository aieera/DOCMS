// getFolder takes an optional { suppressErrorToast }, so the workspace explorer, which shows a
// folder it cannot open as an in-list state (forbidden or not found), does not also get the
// client's generic "Access denied" toast. Without options the call is unchanged for any other
// caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getFolder } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { id: 'f1', name: 'NDAs' } })
})

describe('getFolder', () => {
  it('forwards the request config when given options', async () => {
    await expect(getFolder('f1', SILENT)).resolves.toEqual({ id: 'f1', name: 'NDAs' })
    expect(api.get).toHaveBeenCalledWith('/folders/f1', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await getFolder('f1')
    expect(api.get).toHaveBeenCalledWith('/folders/f1', undefined)
  })
})
