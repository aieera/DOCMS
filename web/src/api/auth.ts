import { SILENT, type CallOptions } from './callOptions'
import { api } from './client'
import { csrfHeaders } from '@/lib/csrf'
import { unwrapList } from '@/lib/unwrapList'
import { stripSessionToken } from '@/lib/stripSessionToken'
import type { User } from '@/types/api'

// suppressErrorToast (client-side only): the sign-in pages show one inline message per failure, so
// the client's generic toast would be a second report of it (QA SD-08). A catch here must never
// log the error: its `config.data` holds the password.

/**
 * What every sign-in route answers, instead of a session, for a user whose password an administrator
 * set (spec §6): 200 with the flag and the token that `changeRequiredPassword` spends, no `user`, no
 * cookie. `omitempty` on the wire: a broken answer has the flag and no token.
 */
export interface PasswordChangeOutcome {
  password_change_required?: boolean
  password_change_token?: string
}

// Silent like the rest: the sign-in page shows every failure of this call inline (PF-18), the 429
// wait included.
export async function login(email: string, password: string, tenantSlug: string) {
  const { data } = await api.post<PasswordChangeOutcome & {
    user: User
    expires_at?: string
    mfa_required?: boolean
    mfa_session_token?: string
    // ADR 0063 — populated when mfa_required is true. Strongest-first.
    mfa_methods?: { method: 'passkey' | 'totp' | 'push' | 'email' | 'sms'; strength: number; destination?: string }[]
  }>('/auth/login', { email, password, tenant_slug: tenantSlug }, SILENT)
  // The session is the HttpOnly cookie; never hand session_token on.
  return stripSessionToken(data)
}

export async function acceptInvite(tenantSlug: string, token: string, password: string) {
  const { data } = await api.post<{
    user_id: string
    email: string
    display_name: string
    tenant_id: string
    tenant_slug: string
  }>('/auth/accept-invite', { tenant_slug: tenantSlug, token, password }, SILENT)
  return data
}

// Always 200 with the same sentence, known account or not: the page must not imply one exists.
export async function forgotPassword(tenantSlug: string, email: string): Promise<{ message: string }> {
  const { data } = await api.post<{ message: string }>('/auth/forgot-password', { email, tenant_slug: tenantSlug }, SILENT)
  return data
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await api.post('/auth/reset-password', { token, new_password: newPassword }, SILENT)
}

// Spends the change token a sign-in answered with (`PasswordChangeOutcome`) on the person's own
// password. Success is a sign-in: the session and CSRF cookies are set and the body is the login's.
// A refused password is a 400 on `password` (the tenant's rules, or the temporary password again); a
// token that is unknown, expired, used or burned is one generic 401. Silent: the sign-in page says
// each failure inline. A catch must never log the error: its `config.data` holds the token and the
// new password.
export async function changeRequiredPassword(token: string, newPassword: string): Promise<{ user: User }> {
  const { data } = await api.post<{ user: User }>(
    '/auth/password/change-required',
    { token, new_password: newPassword },
    SILENT,
  )
  // The session is the HttpOnly cookie; never hand session_token on.
  return stripSessionToken(data)
}

// Minimal tenant people directory — available to EVERY authenticated
// user (the /admin/users list is admin-gated). Feeds @mention pickers
// and the Share dialog's people mode.
export interface DirectoryUser {
  id: string
  display_name: string
  email: string
}

export async function listUserDirectory(q?: string) {
  const { data } = await api.get<{ users: DirectoryUser[] }>('/auth/users/directory', {
    params: q ? { q } : undefined,
  })
  return data.users ?? []
}

export async function getCurrentUser(opts?: CallOptions) {
  const { data } = await api.get<User>('/auth/me', opts as Parameters<typeof api.get>[1])
  return data
}

export async function logout() {
  await api.post('/auth/logout')
}

// H-25 (review round 2): useLogout hard-navigates to /login right after
// wiping local state, and a page unload aborts an in-flight XHR — a slow
// /auth/logout then never revoked the server session and the HttpOnly
// cookie stayed valid. A keepalive fetch is completed by the browser
// after unload. It carries the cookie (credentials) and the CSRF
// double-submit header itself, since it bypasses the axios interceptor.
// Browsers without keepalive fall back to the axios call.
export function supportsKeepalive(): boolean {
  return typeof fetch === 'function' && typeof Request !== 'undefined' && 'keepalive' in Request.prototype
}

export async function revokeSessionForUnload(): Promise<void> {
  if (!supportsKeepalive()) {
    await logout()
    return
  }
  await fetch('/api/v1/auth/logout', {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: csrfHeaders(),
  })
}

export async function verifyMFA(mfa_session_token: string, totp_code: string) {
  const { data } = await api.post<{ user: User } & PasswordChangeOutcome>(
    '/auth/mfa/verify', { mfa_session_token, totp_code }, SILENT,
  )
  return stripSessionToken(data)
}

export async function verifyRecoveryCode(
  mfaSessionToken: string,
  recoveryCode: string,
): Promise<{ user: User } & PasswordChangeOutcome> {
  const { data } = await api.post<{ user: User } & PasswordChangeOutcome>(
    '/auth/mfa/recovery', { mfa_session_token: mfaSessionToken, recovery_code: recoveryCode }, SILENT,
  )
  return stripSessionToken(data)
}

// Active sessions for "Where you're signed in" (My settings, Security). The shape of
// model.SessionSummary (services/auth/internal/model/session.go:27-35): the caller's own session
// comes as `is_current`. The old page read `current`, which the server never sends (PF-1).
export interface SessionRow {
  id: string
  /** Empty when the server has none. */
  ip_address: string
  /** Empty when the server has none. */
  user_agent: string
  created_at: string
  last_activity_at: string
  expires_at: string
  is_current: boolean
}

// suppressErrorToast (client-side only): My settings reports each failure itself, once (PF-18).

export async function listSessions(opts?: CallOptions): Promise<SessionRow[]> {
  // L-3 / Wave 5 pattern 3: same dual-shape normalization as
  // getVersions. Throws on unknown shapes so the consumer's react-
  // query hook surfaces an error state instead of an empty list
  // pretending the user has no other sessions.
  const { data } = await api.get<unknown>('/auth/sessions', opts as Parameters<typeof api.get>[1])
  // Go encodes an empty list as `null` (service/session.go:256): that is no sessions, not a bad shape.
  if (data && typeof data === 'object' && (data as { sessions?: unknown }).sessions === null) return []
  return unwrapList<SessionRow>(data, 'sessions')
}

// The server takes any of the caller's sessions here, the current one included (session.go:279):
// the screen never offers that row.
export async function revokeSession(id: string, opts?: CallOptions) {
  await api.delete(`/auth/sessions/${id}`, opts as Parameters<typeof api.delete>[1])
}

export async function revokeAllSessions(opts?: CallOptions) {
  await api.post('/auth/sessions/revoke-all', undefined, opts as Parameters<typeof api.post>[2])
}

// ADR 0106 — persist the user's UI-language preference. Server
// validates against the SupportedLocales map; 400 means the FE shipped
// a locale we don't have a bundle for. Caller handles the toast. A caller that reports the failure
// itself (My settings: the unsaved-changes bar) passes `suppressErrorToast`, so it is reported once
// (PF-18); one that passes nothing sends what it always did.
export async function updateLocale(
  locale: 'en' | 'ar',
  opts?: CallOptions,
): Promise<void> {
  await api.patch('/auth/me/locale', { locale }, opts as Parameters<typeof api.patch>[2])
}
