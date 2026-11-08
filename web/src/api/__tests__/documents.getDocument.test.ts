// getDocument takes an optional { suppressErrorToast } so a caller that fetches many
// documents and drops the ones that fail (Shared with me) does not also get one
// generic toast per failed request. Without options the call is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getDocument } from '@/api/documents'

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { id: 'd1' } })
})

describe('getDocument', () => {
  it('forwards the request config when given options', async () => {
    const SILENT = { suppressErrorToast: true }
    await expect(getDocument('d1', SILENT)).resolves.toEqual({ id: 'd1' })
    expect(api.get).toHaveBeenCalledWith('/documents/d1', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await getDocument('d1')
    expect(api.get).toHaveBeenCalledWith('/documents/d1', undefined)
  })
})
