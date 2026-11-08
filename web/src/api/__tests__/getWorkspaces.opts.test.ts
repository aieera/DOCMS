// getWorkspaces takes an optional { suppressErrorToast }, for a caller that reports the failure
// itself (the Reports Overview). Most callers hand it to react-query by reference, which passes the
// query context as the first argument, so only the flag is read: nothing of the context may reach
// the request.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getWorkspaces } from '@/api/workspaces'

const WS = { id: 'ws-1', name: 'Contracts' }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { workspaces: [WS] } })
})

describe('getWorkspaces', () => {
  it('asks silently when told to', async () => {
    await expect(getWorkspaces({ suppressErrorToast: true })).resolves.toEqual([WS])
    expect(api.get).toHaveBeenCalledWith('/workspaces', { suppressErrorToast: true })
  })

  it('sends no request config when called bare', async () => {
    await getWorkspaces()
    expect(api.get).toHaveBeenCalledWith('/workspaces', undefined)
  })

  it('drops a query context handed to it by reference', async () => {
    const context = { queryKey: ['workspaces'], signal: new AbortController().signal, meta: undefined }
    await (getWorkspaces as unknown as (ctx: unknown) => Promise<unknown>)(context)
    expect(api.get).toHaveBeenCalledWith('/workspaces', undefined)
  })
})
