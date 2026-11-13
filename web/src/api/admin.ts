import { api } from './client'
import { SILENT } from './callOptions'
import type { User, PaginatedResponse } from '@/types/api'

export async function getUsers(params?: Record<string, string>): Promise<PaginatedResponse<User>> {
  // Backend returns {users, next_cursor}; the rest of the app expects
  // PaginatedResponse<User> ({items, total_count, page_token}). Map here
  // so the table component doesn't need to know about the shape.
  const { data } = await api.get<{ users: User[]; next_cursor?: string }>('/admin/users', { params })
  return {
    items: data.users ?? [],
    total_count: data.users?.length ?? 0,
    page_token: data.next_cursor,
  }
}

export interface InviteUserResponse {
  user: User
  invite_token: string
  tenant_slug: string
}

export async function inviteUser(
  email: string,
  role: string,
  displayName: string,
  workspaceIds?: string[],
): Promise<InviteUserResponse> {
  const { data } = await api.post<InviteUserResponse>('/admin/users/invite', {
    email,
    role,
    display_name: displayName,
    workspace_ids: workspaceIds,
  })
  return data
}

// createUser sidesteps the invite/email round-trip by setting the password
// directly. Useful for dev/demo bootstrap when SMTP isn't wired up.
// `mustChangePassword` is the administrator's choice for this one account: true makes the user pick
// their own password at first sign-in, false lets them keep this one. Left undefined it is not sent,
// and the server applies the tenant's default (`require_change_on_admin_set`).
export async function createUser(
  email: string,
  password: string,
  displayName: string,
  role: string,
  mustChangePassword?: boolean,
): Promise<{ user: User }> {
  const { data } = await api.post<{ user: User }>('/admin/users', {
    email,
    password,
    display_name: displayName,
    role,
    ...(mustChangePassword === undefined ? {} : { must_change_password: mustChangePassword }),
  })
  return data
}

export async function suspendUser(id: string) {
  await api.post(`/admin/users/${id}/suspend`)
}

// Phase 4 — inverse of suspend. Sessions are NOT restored; the user
// must re-authenticate. Validation errors flow through readErrorMessage
// (e.g. "user is already active", "user cannot be reactivated from
// current state").
export async function reactivateUser(id: string) {
  await api.post(`/admin/users/${id}/reactivate`)
}

export async function resetMFA(id: string) {
  await api.post(`/admin/users/${id}/reset-mfa`)
}

export interface ResetLink {
  /** "<tenant_id>.<hex>": the whole secret. It is never stored and never logged; see ResetLinkDialog. */
  reset_token: string
  /** RFC 3339, UTC. The link works once, until then. */
  expires_at: string
}

// An administrator's password reset for a user who cannot sign in: the link is handed over by hand
// (nothing is emailed). 200 with the token, `Cache-Control: no-store`; it signs the user out
// everywhere when used, and a new link voids the previous one. Refusals (403 owner/admin target or not
// an admin, 404, 409 self / not active / not activated, 429 20 an hour) come as the usual error bodies.
// SILENT: the caller reports the failure itself, in the server's words, so the client does not toast
// it as well (one failure, one message).
export async function issueResetLink(id: string): Promise<ResetLink> {
  const { data } = await api.post<ResetLink>(`/admin/users/${id}/reset-link`, undefined, SILENT)
  return data
}

export async function changeUserRole(id: string, role: string) {
  await api.patch(`/admin/users/${id}/role`, { role })
}

// `suppressErrorToast` (client-side only) is for a caller that shows a failed read in its own way (the
// explorer's folder pane drops its activity section), so the client does not also toast it. The
// request is unchanged.
export async function getAuditLog(params?: Record<string, string>, opts?: { suppressErrorToast?: boolean }) {
  // Backend path is /api/v1/audit/events (see services/audit handler).
  // The axios client already prefixes /api/v1.
  const { data } = await api.get('/audit/events', { params, ...opts } as Parameters<typeof api.get>[1])
  return data
}

export async function exportAuditCSV(params?: Record<string, string>) {
  const resp = await api.get('/audit/export', { params, responseType: 'blob' })
  const url = URL.createObjectURL(resp.data as Blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'audit_log.csv'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export async function getTenantSettings() {
  const { data } = await api.get('/admin/settings')
  return data
}

export async function updateTenantSettings(body: Record<string, unknown>) {
  const { data } = await api.put('/admin/settings', body)
  return data
}
