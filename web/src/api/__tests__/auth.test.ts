import { describe, it, expect, vi } from 'vitest'
import { http, HttpResponse } from 'msw'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

import { toast } from 'sonner'
import { server } from '@/test/mocks/server'
import { login, logout, getCurrentUser } from '@/api/auth'

describe('api/auth', () => {
  it('login() posts credentials + tenant_slug and returns the session payload', async () => {
    const data = await login('admin@acme.local', 'pw', 'acme')
    expect(data.user.email).toBe('admin@acme.local')
    expect(data.user.tenant_id).toBeTruthy()
  })

  it('login() forwards tenant_slug in the request body', async () => {
    let captured: unknown = null
    server.use(
      http.post('*/api/v1/auth/login', async ({ request }) => {
        captured = await request.json()
        return HttpResponse.json({
          user: { id: 'u', email: 'x@x.x', tenant_id: 't', display_name: '', role: 'owner', status: 'active', mfa_enabled: false, created_at: '' },
          tenant_id: 't',
        })
      }),
    )
    await login('x@x.x', 'pw', 'my-tenant')
    expect(captured).toMatchObject({ email: 'x@x.x', password: 'pw', tenant_slug: 'my-tenant' })
  })

  it('login() rejects on 401 so callers can toast an error', async () => {
    server.use(
      http.post('*/api/v1/auth/login', () =>
        HttpResponse.json({ error: 'invalid credentials' }, { status: 401 }),
      ),
    )
    await expect(login('a@a.com', 'wrong', 'acme')).rejects.toThrow()
  })

  it.each([
    [429, 'Too Many Requests\n'],
    [500, { type: 'INTERNAL', message: 'internal error' }],
    [400, { type: 'INVALID_ARGUMENT', message: 'invalid JSON', field: 'body' }],
  ])('login() raises no toast of its own on a %i: the sign-in page reports it inline (PF-18)', async (status, body) => {
    server.use(
      http.post('*/api/v1/auth/login', () =>
        typeof body === 'string' ? new HttpResponse(body, { status }) : HttpResponse.json(body, { status }),
      ),
    )
    await expect(login('a@a.com', 'pw', 'acme')).rejects.toThrow()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('logout() issues POST /auth/logout', async () => {
    let called = false
    server.use(
      http.post('*/api/v1/auth/logout', () => {
        called = true
        return HttpResponse.json({}, { status: 204 })
      }),
    )
    await logout()
    expect(called).toBe(true)
  })

  it('getCurrentUser() returns the /me payload', async () => {
    const me = await getCurrentUser()
    expect(me.email).toBe('admin@acme.local')
  })
})
