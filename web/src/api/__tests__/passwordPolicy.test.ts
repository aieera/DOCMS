import { describe, it, expect, vi } from 'vitest'
import { http, HttpResponse } from 'msw'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

import { toast } from 'sonner'
import { server } from '@/test/mocks/server'
import { getAdminPasswordPolicy, getPublicPasswordPolicy, saveAdminPasswordPolicy } from '@/api/passwordPolicy'

const RELAXED = { min_length: 8, require_upper: true, require_lower: false, require_digit: true, require_special: false }

describe('api/passwordPolicy', () => {
  it('asks GET /auth/password-policy for the tenant it is given, as a query parameter', async () => {
    let seen: URL | null = null
    server.use(
      http.get('*/api/v1/auth/password-policy', ({ request }) => {
        seen = new URL(request.url)
        return HttpResponse.json(RELAXED)
      }),
    )
    const policy = await getPublicPasswordPolicy('acme')
    expect(seen).not.toBeNull()
    expect(seen!.pathname).toBe('/api/v1/auth/password-policy')
    expect(seen!.searchParams.get('tenant')).toBe('acme')
    expect(policy).toEqual(RELAXED)
  })

  it('passes a tenant id the way it passes a slug, escaped', async () => {
    let tenant: string | null = null
    server.use(
      http.get('*/api/v1/auth/password-policy', ({ request }) => {
        tenant = new URL(request.url).searchParams.get('tenant')
        return HttpResponse.json(RELAXED)
      }),
    )
    await getPublicPasswordPolicy('019a5c1e-0000-7000-8000-000000000002')
    expect(tenant).toBe('019a5c1e-0000-7000-8000-000000000002')
  })

  it('returns the five rules and nothing else the server may add', async () => {
    server.use(
      http.get('*/api/v1/auth/password-policy', () =>
        HttpResponse.json({ ...RELAXED, require_change_on_admin_set: true, extra: 'x' }),
      ),
    )
    expect(await getPublicPasswordPolicy('acme')).toEqual(RELAXED)
  })

  it.each([
    [500, { type: 'INTERNAL', message: 'internal error' }],
    [429, { type: 'RATE_LIMITED', message: 'rate limit exceeded' }],
  ])('rejects on a %i and raises no toast of its own: the page keeps the default rules', async (status, body) => {
    server.use(http.get('*/api/v1/auth/password-policy', () => HttpResponse.json(body, { status })))
    await expect(getPublicPasswordPolicy('acme')).rejects.toThrow()
    expect(toast.error).not.toHaveBeenCalled()
  })

  // A route nobody proxies answers the SPA shell with a 200: that is no policy, and reading its
  // missing numbers as 0 or NaN would pass or fail every password.
  it.each([
    ['the page shell', new HttpResponse('<!doctype html><html></html>', { headers: { 'Content-Type': 'text/html' } })],
    ['an empty object', HttpResponse.json({})],
    ['a string for the length', HttpResponse.json({ ...RELAXED, min_length: '8' })],
    ['a missing class', HttpResponse.json({ min_length: 8, require_upper: true })],
    ['null', HttpResponse.json(null)],
  ])('rejects %s: it is not a policy', async (_name, response) => {
    server.use(http.get('*/api/v1/auth/password-policy', () => response))
    await expect(getPublicPasswordPolicy('acme')).rejects.toThrow()
  })
})

const ADMIN = { ...RELAXED, require_change_on_admin_set: true }

describe('api/passwordPolicy: the administrator\'s policy', () => {
  it('reads GET /admin/password-policy: the five rules and the forced-change default, nothing else', async () => {
    let path = ''
    server.use(
      http.get('*/api/v1/admin/password-policy', ({ request }) => {
        path = new URL(request.url).pathname
        return HttpResponse.json({ ...ADMIN, updated_at: '2026-11-12T00:00:00Z' })
      }),
    )
    expect(await getAdminPasswordPolicy()).toEqual(ADMIN)
    expect(path).toBe('/api/v1/admin/password-policy')
  })

  it.each([
    ['the page shell', new HttpResponse('<!doctype html><html></html>', { headers: { 'Content-Type': 'text/html' } })],
    ['an empty object', HttpResponse.json({})],
    ['the public shape, without the forced-change default', HttpResponse.json(RELAXED)],
    ['a string for the length', HttpResponse.json({ ...ADMIN, min_length: '8' })],
    ['null', HttpResponse.json(null)],
  ])('rejects %s: it is not an administrator\'s policy', async (_name, response) => {
    server.use(http.get('*/api/v1/admin/password-policy', () => response))
    await expect(getAdminPasswordPolicy()).rejects.toThrow()
  })

  it('raises no toast of its own when the read fails: the page says so itself', async () => {
    vi.mocked(toast.error).mockClear()
    server.use(
      http.get('*/api/v1/admin/password-policy', () =>
        HttpResponse.json({ type: 'INTERNAL', message: 'internal error' }, { status: 500 }),
      ),
    )
    await expect(getAdminPasswordPolicy()).rejects.toThrow()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('replaces the policy with PUT /admin/password-policy and exactly the six fields', async () => {
    let seen: { method: string; body: unknown } | null = null
    server.use(
      http.put('*/api/v1/admin/password-policy', async ({ request }) => {
        seen = { method: request.method, body: await request.json() }
        return HttpResponse.json(ADMIN)
      }),
    )
    await expect(saveAdminPasswordPolicy(ADMIN)).resolves.toBeUndefined()
    expect(seen).toEqual({ method: 'PUT', body: ADMIN })
  })

  it('rejects a refusal, and raises no toast of its own: the page shows the reason once', async () => {
    vi.mocked(toast.error).mockClear()
    server.use(
      http.put('*/api/v1/admin/password-policy', () =>
        HttpResponse.json({ type: 'VALIDATION', message: 'min_length must be between 8 and 72' }, { status: 400 }),
      ),
    )
    await expect(saveAdminPasswordPolicy({ ...ADMIN, min_length: 99 })).rejects.toThrow()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
