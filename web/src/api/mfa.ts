// ADR 0063 — multi-method MFA client. Mirrors /api/v1/auth/mfa/* and
// /api/v1/admin/mfa/policy. The login picker uses the public
// (mfa-session-token gated) routes; the settings page uses the
// authenticated enrollment routes; the admin tenant page uses the
// policy routes.

import { SILENT, type CallOptions } from './callOptions'
import type { PasswordChangeOutcome } from './auth'
import { api } from './client'
import { stripSessionToken } from '@/lib/stripSessionToken'
import type { User } from '@/types/api'

export type MFAMethod = 'passkey' | 'totp' | 'push' | 'email' | 'sms'

export interface EnrolledMethod {
  method: MFAMethod
  strength: number
  destination?: string // masked: "***2671" / "a***@example.com"
}

export interface TenantMFAPolicy {
  mode: 'disabled' | 'optional' | 'required' | 'conditional'
  allowed_methods: MFAMethod[]
  conditional_actions: string[]
  updated_at?: string
}

// ---- public (post-password, mfa_session_token gated) ---------------------

// suppressErrorToast (client-side only): the sign-in page shows one inline message per failure, so
// the client's generic toast would be a second report of it (QA SD-08).
// The start calls wait on SMTP or Twilio, and the server sets no deadline on either (a hung SMTP
// holds the request until the gateway gives up), so the page stops waiting after 20 s: the call
// fails as a network error and the picker comes back. The session check that follows a refused
// code gets the same bound. The verifies get none: one that times out here may have signed in.
export const MFA_START_TIMEOUT_MS = 20_000
const START = { suppressErrorToast: true, timeout: MFA_START_TIMEOUT_MS } as Parameters<typeof api.post>[2]

export async function listEnrolledMethodsByMFASession(mfa_session_token: string): Promise<EnrolledMethod[]> {
  const { data } = await api.post<{ methods: EnrolledMethod[] }>('/auth/mfa/methods', { mfa_session_token }, START)
  return data.methods ?? []
}

export async function startEmailOTP(mfa_session_token: string): Promise<void> {
  await api.post('/auth/mfa/email/start', { mfa_session_token }, START)
}
export async function verifyEmailOTP(mfa_session_token: string, code: string) {
  const { data } = await api.post<{ user: User } & PasswordChangeOutcome>('/auth/mfa/email/verify', { mfa_session_token, code }, SILENT)
  return stripSessionToken(data)
}

export async function startSMSOTP(mfa_session_token: string): Promise<void> {
  await api.post('/auth/mfa/sms/start', { mfa_session_token }, START)
}
export async function verifySMSOTP(mfa_session_token: string, code: string) {
  const { data } = await api.post<{ user: User } & PasswordChangeOutcome>('/auth/mfa/sms/verify', { mfa_session_token, code }, SILENT)
  return stripSessionToken(data)
}

export async function startPushChallenge(mfa_session_token: string): Promise<{ challenge_id: string }> {
  const { data } = await api.post<{ challenge_id: string }>('/auth/mfa/push/start', { mfa_session_token }, START)
  return data
}
export async function verifyPushChallenge(mfa_session_token: string, challenge_id: string, ack: string) {
  const { data } = await api.post<{ user: User } & PasswordChangeOutcome>('/auth/mfa/push/verify', { mfa_session_token, challenge_id, ack }, SILENT)
  return stripSessionToken(data)
}

// ---- authenticated enrollment --------------------------------------------

export async function listMyEnrolledMethods(opts?: CallOptions): Promise<EnrolledMethod[]> {
  // The server sends `null`, not an empty list, for none.
  const { data } = await api.get<{ methods: EnrolledMethod[] | null }>(
    '/auth/mfa/methods',
    opts as Parameters<typeof api.get>[1],
  )
  return data.methods ?? []
}

// suppressErrorToast (client-side only): the Other verification methods card reports each failure
// itself, once (PF-18).
const config = (opts?: CallOptions) => opts as Parameters<typeof api.post>[2]

// Enrolling sends a code and leaves the factor `pending`; it is
// activated only by the matching enroll/verify call with that code.
// Enroll answers 409 METHOD_UNAVAILABLE when the tenant has no sender.
export async function enrollEmailMFA(email: string, opts?: CallOptions): Promise<void> {
  await api.post('/auth/mfa/email/enroll', { email }, config(opts))
}
export async function enrollSMSMFA(phone: string, opts?: CallOptions): Promise<void> {
  await api.post('/auth/mfa/sms/enroll', { phone }, config(opts))
}
export async function verifyEmailEnrollment(code: string, opts?: CallOptions): Promise<void> {
  await api.post('/auth/mfa/email/enroll/verify', { code }, config(opts))
}
export async function verifySMSEnrollment(code: string, opts?: CallOptions): Promise<void> {
  await api.post('/auth/mfa/sms/enroll/verify', { code }, config(opts))
}
export async function registerPushDevice(input: { platform: 'fcm' | 'apns'; token: string; label: string }) {
  const { data } = await api.post<{ device_id: string; ack_key: string }>('/auth/mfa/push/devices', input)
  return data
}
// Changes only user_mfa_methods (service/mfa_methods.go:655-665): a 204 for `totp`, `push` or
// `passkey` turns nothing off, so only email and SMS may be offered.
export async function disableMFAMethod(method: MFAMethod, opts?: CallOptions): Promise<void> {
  await api.delete(`/auth/mfa/methods/${method}`, opts as Parameters<typeof api.delete>[1])
}

// ---- admin tenant policy --------------------------------------------------

export async function getTenantMFAPolicy(): Promise<TenantMFAPolicy> {
  const { data } = await api.get<TenantMFAPolicy>('/admin/mfa/policy')
  return data
}
export async function saveTenantMFAPolicy(p: TenantMFAPolicy): Promise<void> {
  await api.put('/admin/mfa/policy', p)
}
