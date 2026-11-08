// A response with no body (a bare 502 or 423 from a proxy) reaches axios as `data: ''`. That is no
// reason: readErrorMessage reads it as null, so the interceptor's own wording (and every caller's
// `readErrorMessage(e) ?? <their sentence>`) applies, where an empty string used to give an empty toast.
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { api } from '@/api/client'

beforeEach(() => {
  for (const fn of Object.values(toast)) fn.mockReset()
})

const shown = () => toast.error.mock.calls.map((c) => c[0])

describe('the client interceptor on a bodiless failure', () => {
  it.each([
    [402, 'This feature is not included in your license.'],
    [423, 'License expired — writes are locked. Renew to restore write access.'],
    [500, 'Server error — please retry'],
    [403, 'Access denied'],
  ])('a bodiless %i toasts the interceptor\'s own sentence, not an empty one', async (status, sentence) => {
    server.use(http.get('*/api/v1/probe', () => new HttpResponse(null, { status })))
    await api.get('/probe').catch(() => {})
    expect(shown()).toEqual([sentence])
  })

  it('a failure with a reason still says it', async () => {
    server.use(http.get('*/api/v1/probe', () => HttpResponse.json({ message: 'Writes are locked until Monday' }, { status: 423 })))
    await api.get('/probe').catch(() => {})
    expect(shown()).toEqual(['Writes are locked until Monday'])
  })
})
