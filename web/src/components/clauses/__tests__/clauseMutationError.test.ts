import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { notify } from '@/lib/notify'
import { reportMutationFailure } from '../clauseMutationError'

beforeEach(() => {
  vi.mocked(notify.error).mockReset()
})

describe('reportMutationFailure', () => {
  it('raises exactly one error toast with the message alone when the service gave no reason', () => {
    reportMutationFailure('Save failed', new Error('network'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('Save failed')
  })

  it('puts the service\'s reason under the message', () => {
    reportMutationFailure('Save failed', { response: { status: 400, data: { error: 'a clause with that name exists' } } })
    expect(notify.error).toHaveBeenCalledTimes(1)
    const [message, opts] = vi.mocked(notify.error).mock.calls[0]
    expect(message).toBe('Save failed')
    expect(opts?.description).toMatch(/a clause with that name exists/i)
  })

  it('treats a bodiless response (a bare proxy 502) as no reason', () => {
    reportMutationFailure('Create failed', { response: { status: 502, data: '' } })
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('Create failed')
  })

  it('never raises a success toast', () => {
    reportMutationFailure('Save failed', undefined)
    expect(notify.success).not.toHaveBeenCalled()
  })
})
