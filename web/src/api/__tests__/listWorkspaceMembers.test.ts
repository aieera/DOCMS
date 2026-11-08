// listWorkspaceMembers takes an optional { suppressErrorToast }, so the workspace header, which
// simply hides its member stack when the list cannot be read, does not also get the client's
// generic "Access denied" toast: ListWorkspaceMembers answers 403 to a user who reaches the
// workspace through a folder grant or the default workspace, while GetWorkspace lets them in
// (PF-15). Without options the call is unchanged for any other caller.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { listWorkspaceMembers } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }
const MEMBER = { user_id: 'u-1', email: 'sam@example.com', role: 'admin', added_at: '2026-01-01T00:00:00Z' }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { items: [MEMBER] } })
})

describe('listWorkspaceMembers', () => {
  it('forwards the request config when given options', async () => {
    await expect(listWorkspaceMembers('ws-1', SILENT)).resolves.toEqual([MEMBER])
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/members', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await expect(listWorkspaceMembers('ws-1')).resolves.toEqual([MEMBER])
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1/members', undefined)
  })

  it('answers an empty list when the response has no items', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: {} })
    await expect(listWorkspaceMembers('ws-1', SILENT)).resolves.toEqual([])
  })
})
