// getWorkspace and setVersionLabel take an optional { suppressErrorToast }: the explorer shows a
// workspace it cannot open as a page of its own, and a version row words a refused label itself, so
// neither wants the client's generic toast as well. Without options the request is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), patch: vi.fn() },
}))

import { api } from '@/api/client'
import { setVersionLabel } from '@/api/documents'
import { getWorkspace } from '@/api/workspaces'

const SILENT = { suppressErrorToast: true }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { id: 'ws-1' } })
  vi.mocked(api.patch).mockReset().mockResolvedValue({ data: { id: 'v1', label: 'x' } })
})

describe('getWorkspace', () => {
  it('forwards the request config when given options', async () => {
    await expect(getWorkspace('ws-1', SILENT)).resolves.toEqual({ id: 'ws-1' })
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await getWorkspace('ws-1')
    expect(api.get).toHaveBeenCalledWith('/workspaces/ws-1', undefined)
  })
})

describe('setVersionLabel', () => {
  it('forwards the request config when given options, beside the label', async () => {
    await setVersionLabel('d1', 'v1', 'Signed', SILENT)
    expect(api.patch).toHaveBeenCalledWith('/documents/d1/versions/v1/label', { label: 'Signed' }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await setVersionLabel('d1', 'v1', 'Signed')
    expect(api.patch).toHaveBeenCalledWith('/documents/d1/versions/v1/label', { label: 'Signed' }, undefined)
  })
})
