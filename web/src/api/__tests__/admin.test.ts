import { beforeEach, describe, it, expect, vi } from 'vitest'
import { http, HttpResponse } from 'msw'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { server } from '@/test/mocks/server'
import {
  createUser,
  getUsers,
  inviteUser,
  suspendUser,
  resetMFA,
  issueResetLink,
  getAuditLog,
  getTenantSettings,
  updateTenantSettings,
} from '@/api/admin'

describe('api/admin', () => {
  beforeEach(() => {
    for (const fn of Object.values(toast)) fn.mockReset()
  })

  it('getUsers() adapts backend {users,next_cursor} to {items,total_count,page_token}', async () => {
    // The frontend expects PaginatedResponse<User>. The backend (auth
    // service remediation 04b) returns {users, next_cursor}. The adapter
    // in api/admin.ts is the glue — pin its contract here.
    server.use(
      http.get('*/api/v1/admin/users', () =>
        HttpResponse.json({
          users: [
            { id: '1', email: 'a@a.com' },
            { id: '2', email: 'b@b.com' },
          ],
          next_cursor: 'cursor-xyz',
        }),
      ),
    )
    const got = await getUsers()
    expect(got.items).toHaveLength(2)
    expect(got.total_count).toBe(2)
    expect(got.page_token).toBe('cursor-xyz')
  })

  it('getUsers() handles a backend response with no users field gracefully', async () => {
    server.use(
      http.get('*/api/v1/admin/users', () => HttpResponse.json({})),
    )
    const got = await getUsers()
    expect(got.items).toEqual([])
    expect(got.total_count).toBe(0)
  })

  it('getUsers() forwards query params', async () => {
    let url = ''
    server.use(
      http.get('*/api/v1/admin/users', ({ request }) => {
        url = request.url
        return HttpResponse.json({ users: [], next_cursor: '' })
      }),
    )
    await getUsers({ status: 'suspended', q: 'alice' })
    expect(url).toContain('status=suspended')
    expect(url).toContain('q=alice')
  })

  it('inviteUser() sends display_name + role', async () => {
    let body: unknown = null
    server.use(
      http.post('*/api/v1/admin/users/invite', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ invite_token: 't' }, { status: 201 })
      }),
    )
    await inviteUser('alice@acme.local', 'member', 'Alice')
    expect(body).toMatchObject({
      email: 'alice@acme.local',
      role: 'member',
      display_name: 'Alice',
    })
  })

  it('createUser() sends must_change_password only when it is given', async () => {
    const bodies: Record<string, unknown>[] = []
    server.use(
      http.post('*/api/v1/admin/users', async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({ user: { id: 'u1' } }, { status: 201 })
      }),
    )
    await createUser('a@acme.local', 'Str0ng!Passw0rd', 'A', 'member')
    await createUser('b@acme.local', 'Str0ng!Passw0rd', 'B', 'admin', true)
    await createUser('c@acme.local', 'Str0ng!Passw0rd', 'C', 'member', false)
    expect(bodies[0]).toEqual({ email: 'a@acme.local', password: 'Str0ng!Passw0rd', display_name: 'A', role: 'member' })
    expect('must_change_password' in bodies[0]).toBe(false)
    expect(bodies[1]).toMatchObject({ role: 'admin', must_change_password: true })
    expect(bodies[2]).toMatchObject({ must_change_password: false })
  })

  it('suspendUser() POSTs to the user-scoped suspend URL', async () => {
    let url = ''
    server.use(
      http.post('*/api/v1/admin/users/:id/suspend', ({ request }) => {
        url = request.url
        return HttpResponse.json({}, { status: 204 })
      }),
    )
    await suspendUser('user-123')
    expect(url).toContain('/admin/users/user-123/suspend')
  })

  it('resetMFA() POSTs to the user-scoped reset-mfa URL', async () => {
    let url = ''
    server.use(
      http.post('*/api/v1/admin/users/:id/reset-mfa', ({ request }) => {
        url = request.url
        return HttpResponse.json({}, { status: 204 })
      }),
    )
    await resetMFA('user-xyz')
    expect(url).toContain('/admin/users/user-xyz/reset-mfa')
  })

  it('issueResetLink() POSTs to the user-scoped reset-link URL and returns the token and expiry', async () => {
    let seen: { url: string; method: string } | null = null
    server.use(
      http.post('*/api/v1/admin/users/:id/reset-link', ({ request }) => {
        seen = { url: request.url, method: request.method }
        return HttpResponse.json({ reset_token: 'tenant.abc123', expires_at: '2026-11-12T10:30:00Z' })
      }),
    )
    await expect(issueResetLink('user-xyz')).resolves.toEqual({
      reset_token: 'tenant.abc123',
      expires_at: '2026-11-12T10:30:00Z',
    })
    expect(seen).toMatchObject({ method: 'POST' })
    expect((seen as { url: string } | null)?.url).toContain('/admin/users/user-xyz/reset-link')
  })

  // The row action says the failure itself, in the server's words: the request must not also raise
  // the client's own toast (a 403, 429 or 5xx each have one) or one failure shows two messages.
  it.each([403, 429, 500])('issueResetLink() raises no toast of its own on a %i', async (status) => {
    server.use(
      http.post('*/api/v1/admin/users/:id/reset-link', () => HttpResponse.json({ message: 'refused' }, { status })),
    )
    await expect(issueResetLink('user-xyz')).rejects.toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('getAuditLog() hits /audit/events (fixed from legacy /admin/audit-log)', async () => {
    let url = ''
    server.use(
      http.get('*/api/v1/audit/events', ({ request }) => {
        url = request.url
        return HttpResponse.json({ events: [] })
      }),
    )
    await getAuditLog()
    expect(url).toContain('/audit/events')
  })

  it('getTenantSettings() + updateTenantSettings() round-trip feature flags', async () => {
    const flags = await getTenantSettings()
    expect(flags).toHaveProperty('ai_enabled')
    const out = await updateTenantSettings({ ai_enabled: false })
    expect(out).toMatchObject({ ai_enabled: false })
  })
})
