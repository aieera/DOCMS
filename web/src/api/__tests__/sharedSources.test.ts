// The two requests that name what is shared with the viewer (their grants, and the folder
// list) take an optional { suppressErrorToast }, so the Shared with me page, which reports a
// failed source itself with a banner and Retry, does not also get the client's generic
// "Server error" toast (twice, with the query's one retry). Without options the call is
// unchanged for any other caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getMyGrants } from '@/api/permissions'
import { getSharedWithMe } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset()
})

describe('getMyGrants', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockResolvedValue({ data: [{ id: 'g1' }] })
  })

  it('forwards the request config when given options', async () => {
    await expect(getMyGrants(SILENT)).resolves.toEqual([{ id: 'g1' }])
    expect(api.get).toHaveBeenCalledWith('/permissions/mine', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await getMyGrants()
    expect(api.get).toHaveBeenCalledWith('/permissions/mine', undefined)
  })

  it('still answers an empty list for a body that is not a list', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: null })
    await expect(getMyGrants(SILENT)).resolves.toEqual([])
  })
})

describe('getSharedWithMe', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockResolvedValue({ data: { items: [{ granted_via: 'user' }] } })
  })

  it('forwards the request config when given options', async () => {
    await expect(getSharedWithMe(SILENT)).resolves.toEqual([{ granted_via: 'user' }])
    expect(api.get).toHaveBeenCalledWith('/folders/shared-with-me', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await getSharedWithMe()
    expect(api.get).toHaveBeenCalledWith('/folders/shared-with-me', undefined)
  })

  it('still answers an empty list for a body without items', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: {} })
    await expect(getSharedWithMe(SILENT)).resolves.toEqual([])
  })
})
