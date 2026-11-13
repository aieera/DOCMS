/**
 * The auth service's real failure responses, copied from the Go source (never from a plan), for
 * every test of a sign-in flow. Each body cites where it is produced, so a reviewer can compare it
 * with the handler. Two shapes exist on the wire:
 *
 * - `writeError` (handler.go:88-115, pkg/errors/errors.go:249-255): `{ type, message, field?,
 *   correlation_id }`. Note the re-stamps: `ErrUnauthorized` matches `ErrInvalidCredentials` on
 *   (Kind, Code), so **every** service 401 reads "invalid credentials".
 * - hand-written maps and text: `{ error }` (410, 501, 404, passkey 400) has no `type`, no `message`
 *   and no correlation id, and the two middlewares answer plain text with a trailing newline.
 */
export const CORRELATION_ID = '019a5c1e-7b3d-7f2a-9c41-6e0d2f8b1a57' // uuid.NewV7, correlation.go:131

const reported = { correlation_id: CORRELATION_ID }

export const authBody = {
  // handler.go:97-100, for login.go:51,77,83,128 and every vdmserr.ErrUnauthorized
  // (MFA: mfa.go:342-392, mfa_methods.go:684-701; unknown reset token: service/password_reset.go:124-143).
  unauthorized: { type: 'UNAUTHORIZED', message: 'invalid credentials', ...reported },
  // handler.go:101-104 for service.go:259 (Kind Forbidden, re-stamped to 429).
  locked: { type: 'RATE_LIMITED', message: 'account temporarily locked', ...reported },
  // login.go:201 (`message` is the server's sentence, never shown).
  mfaEnrollmentRequired: {
    type: 'MFA_ENROLLMENT_REQUIRED',
    message: 'multi-factor authentication is required by your administrator; enroll a method to sign in',
    ...reported,
  },
  // service.go:269, from session.go:42 (every login flow) and webauthn_flows.go:388.
  accountNotActive: { type: 'ACCOUNT_NOT_ACTIVE', message: 'this account is not active', ...reported },
  // handler.go:105-111 for mfa_methods.go:672 (a plain errors.New; `message` is err.Error()).
  methodUnavailable: { type: 'METHOD_UNAVAILABLE', message: 'mfa: method unavailable', ...reported },
  // service/mfa.go:652-655: `POST /auth/mfa/verify` for a user with no TOTP secret (vdmserr.Conflict).
  mfaSecretMissing: { type: 'CONFLICT', message: 'mfa secret missing', ...reported },
  // pkg/errors/errors.go:265-270 and :297-300: a non-domain error, scrubbed.
  internal: { type: 'INTERNAL', message: 'internal error', ...reported },
  // handler.go:118-128: readJSON, on any strict route (unknown key or broken JSON).
  invalidBody: { type: 'INVALID_ARGUMENT', message: 'invalid JSON', field: 'body', ...reported },
  // admin.go:349, :356, :404 (invite); service.go:183, :198 (invite and reset).
  inviteTokenRequired: { type: 'INVALID_ARGUMENT', message: 'required', field: 'token', ...reported },
  inviteTokenFailed: { type: 'INVALID_ARGUMENT', message: 'invitation invalid or expired', field: 'token', ...reported },
  inviteTenantUnknown: { type: 'INVALID_ARGUMENT', message: 'unknown tenant', field: 'tenant_slug', ...reported },
  // password_policy.go:231-236 (validatePasswordAgainst), reached from invite (admin.go:357) and reset
  // (password_reset.go:132). The default policy's minimum is 12 bytes; a tenant's own minimum replaces
  // the 12, and past 72 bytes the message is "must be at most 72 bytes".
  passwordLength: { type: 'INVALID_ARGUMENT', message: 'must be at least 12 bytes', field: 'password', ...reported },
  // password_policy.go:268-270: the rules the policy requires, here all four.
  passwordMix: {
    type: 'INVALID_ARGUMENT',
    message: 'must include upper, lower, digit, and one of !@#$%^&*',
    field: 'password',
    ...reported,
  },
  // service/password_change.go:142: the same field as the policy refusals, for the temporary password reused.
  passwordSameAsTemporary: {
    type: 'INVALID_ARGUMENT',
    message: 'must differ from the temporary password',
    field: 'password',
    ...reported,
  },
  // handler/password_reset.go:50.
  resetGone: { error: 'this reset link is no longer valid' },
  // handler/webauthn.go:239-241, :243-245, :250-252.
  passkeyNotConfigured: { error: 'passkey support not configured on this deploy (set SEDOC_WEBAUTHN_RPID)' },
  passkeySessionInvalid: { error: 'session_token invalid or expired — restart the flow' },
  passkeyNone: {
    error: 'no passkey registered for this account — sign in with your password and add one in Settings → Security',
  },
  // pkg/middleware/ratelimit_ip.go:60 (`http.Error` appends the newline) and ratelimit.go:89-93.
  ipLimited: 'Too Many Requests\n',
  tenantLimited: { type: 'RATE_LIMITED', message: 'rate limit exceeded', ...reported },
  // Kong's rate-limiting plugin, in front of the routes in deploy/gateway/kong.yaml.
  kongLimited: { message: 'API rate limit exceeded' },
  // Two-step in My settings. Session routes, so every refusal is a 400 or a 409, never a 401.
  // service/mfa.go:155 (new codes) and :196 (confirm).
  totpInvalid: { type: 'INVALID_ARGUMENT', message: 'invalid code', field: 'totp_code', ...reported },
  // service/mfa.go:42-47: the right code from a time-step already used (new codes only).
  totpUsed: {
    type: 'TOTP_CODE_USED',
    message: 'this code was already used; wait for the next code',
    field: 'totp_code',
    ...reported,
  },
  // service/mfa.go:239 (turn off): the field is `code`, for a TOTP code and a recovery code alike.
  disableInvalid: { type: 'INVALID_ARGUMENT', message: 'invalid code', field: 'code', ...reported },
  // service/mfa.go:50 (set-up while on), :135 (new codes while off), :185 (confirm with no pending
  // secret), :223 (turn off while off).
  mfaAlreadyOn: { type: 'CONFLICT', message: 'two-step verification is already on; turn it off first', ...reported },
  mfaNotOn: { type: 'CONFLICT', message: 'two-step verification is not on', ...reported },
  mfaNotSetUp: { type: 'CONFLICT', message: 'mfa not set up', ...reported },
  mfaNotEnabled: { type: 'CONFLICT', message: 'mfa not enabled', ...reported },
  // pkg/middleware/gatewaysig.go:146, :157: outermost, on every route, so also on /auth/login.
  gatewayUnsigned: 'missing gateway signature\n',
  gatewayBadSignature: 'invalid gateway signature\n',
} as const

/** The `user` of every sign-in success: `model.PublicView` (model/user.go:56-69), no slug and no avatar. */
export const signedInUser = {
  id: '019a5c1e-0000-7000-8000-000000000001',
  tenant_id: '019a5c1e-0000-7000-8000-000000000100',
  email: 'alice@example.com',
  display_name: 'Alice',
  role: 'member',
  status: 'active',
  mfa_enabled: false,
  locale: 'en',
  created_at: '2026-01-05T09:00:00Z',
} as const

/**
 * What `POST /auth/login` answers when a second step is needed (endpoints.go:157-163): no user and no
 * session. `mfa_methods` is `omitempty`, so an empty list is absent; the destinations are masked.
 */
export const mfaChallenge = {
  mfa_required: true,
  mfa_session_token: 'mfa-session-token',
  mfa_methods: [
    { method: 'totp', strength: 4 },
    { method: 'email', strength: 2, destination: 'a***@example.com' },
  ],
} as const

/**
 * Second-factor methods as `POST /auth/login` lists them (service/mfa_methods.go `EnrolledMethod`):
 * the server's order is strongest first, and the destinations are masked by `maskEmail` (the first
 * and last letter before the @ stay: "alice@…" is "a***e@…") and `maskPhone` (the last four digits).
 */
export const mfaMethod = {
  passkey: { method: 'passkey', strength: 5 },
  totp: { method: 'totp', strength: 4 },
  push: { method: 'push', strength: 3 },
  email: { method: 'email', strength: 2, destination: 'a***e@example.com' },
  sms: { method: 'sms', strength: 1, destination: '***2671' },
} as const

/**
 * What every sign-in route answers for a user whose password an administrator set (handler/endpoints.go
 * `loginResponse`): 200, every factor passed, no user and no session cookie, only the token that
 * POST /auth/password/change-required spends. `omitempty`: a broken answer has the flag and no token.
 */
export function passwordChangeWith(token: string | null = 'change-token') {
  return { password_change_required: true, ...(token === null ? {} : { password_change_token: token }) }
}

/** A challenge on the token `tok` (endpoints.go:157-163). `mfa_methods` is `omitempty`: none is absent. */
export function mfaChallengeWith(methods: readonly { method: string; strength: number; destination?: string }[]) {
  return { mfa_required: true, mfa_session_token: 'tok', ...(methods.length > 0 ? { mfa_methods: methods } : {}) }
}

/** What `api` rejects with for that response: the axios shape the code under test reads. */
export function axiosFailure(status: number, data: unknown, headers: Record<string, string> = {}) {
  return { isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data, headers } }
}

/** What `api` rejects with when no response came back. */
export const axiosNetworkFailure = { isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' }
