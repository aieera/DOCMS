// getAuditLog takes an optional { suppressErrorToast }, so the explorer's folder pane, which drops its
// activity section when the read fails, does not also get the client's generic toast. Without options
// the request is exactly what it was for the audit-log page.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { getAuditLog } from '@/api/admin'

const PARAMS = { resource_type: 'folder', resource_id: 'f1', page_size: '5' }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { events: [] } })
})

describe('getAuditLog', () => {
  it('carries suppressErrorToast in the request config, beside the params, when asked', async () => {
    await expect(getAuditLog(PARAMS, { suppressErrorToast: true })).resolves.toEqual({ events: [] })
    expect(api.get).toHaveBeenCalledWith('/audit/events', { params: PARAMS, suppressErrorToast: true })
  })

  it('sends the params alone when called without options', async () => {
    await getAuditLog(PARAMS)
    expect(api.get).toHaveBeenCalledWith('/audit/events', { params: PARAMS })
  })

  it('sends no params when called with none', async () => {
    await getAuditLog()
    expect(api.get).toHaveBeenCalledWith('/audit/events', { params: undefined })
  })
})
