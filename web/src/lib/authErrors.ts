// What a failed sign-in call means for the person in front of it. Every rule below was read from the
// Go source (services/auth, pkg/errors, pkg/middleware), which is the authority: `src/test/authFixtures.ts`
// holds the real bodies with their file and line. Messages are `auth:error.<kind>`.
//
// Never log what comes in here: an axios error's `config.data` holds the password (PF-44).
import { isAxiosError } from 'axios'

export type AuthFlow = 'login' | 'passkey' | 'mfa' | 'reset' | 'invite' | 'change'

export type AuthErrorKind =
  | 'invalid'
  | 'rate_limited'
  | 'locked'
  | 'mfa_enrollment_required'
  | 'account_not_active'
  | 'passkey_none'
  | 'passkey_off'
  | 'passkey_cancelled'
  | 'passkey_failed'
  | 'code_invalid'
  | 'method_unavailable'
  | 'reset_expired'
  | 'change_expired'
  | 'invite_invalid'
  | 'password_policy'
  | 'server'
  | 'network'

interface WireResponse {
  status?: number
  data?: unknown
  headers?: unknown
}

/** The `writeError` body (pkg/errors HTTPError). Other responses carry `{ error }` or plain text. */
interface WireError {
  type?: unknown
  message?: unknown
  field?: unknown
  correlation_id?: unknown
}

function responseOf(err: unknown): WireResponse | null {
  const res = (err as { response?: unknown } | null | undefined)?.response
  return res !== null && typeof res === 'object' ? (res as WireResponse) : null
}

function bodyOf(res: WireResponse): WireError {
  return res.data !== null && typeof res.data === 'object' ? (res.data as WireError) : {}
}

// The browser's refusal arrives as a DOMException; `name` rather than `instanceof`, which is false
// across realms. `api/webauthn.ts` reports a null credential the same way.
function classifyWithoutResponse(err: unknown, flow: AuthFlow): AuthErrorKind {
  if (isAxiosError(err)) return 'network'
  const name = (err as { name?: unknown } | null | undefined)?.name
  if (name === 'NotAllowedError' || (flow === 'passkey' && name === 'AbortError')) return 'passkey_cancelled'
  return flow === 'passkey' ? 'passkey_failed' : 'network'
}

function classifyUnauthorized(data: unknown, flow: AuthFlow): AuthErrorKind {
  // A text 401 is the gateway-signature check in front of every route (gatewaysig.go:146, :157): a
  // broken proxy, which says nothing about the credentials. The service's own 401s are JSON.
  if (typeof data === 'string' && data.trim() !== '') return 'server'
  switch (flow) {
    case 'login':
      return 'invalid'
    case 'mfa':
      return 'code_invalid'
    // One sentence for an unknown account and for a known one with no passkey (404): the page must
    // not say which accounts exist (PF-12).
    case 'passkey':
      return 'passkey_none'
    // An unknown token (service/password_reset.go:124-143), which the user meets only as a dead link.
    case 'reset':
      return 'reset_expired'
    // The one generic answer for a change token that is unknown, expired, used or burned (after five
    // refused passwords): nothing to retry on, so the way on is to sign in again.
    case 'change':
      return 'change_expired'
    default:
      return 'server'
  }
}

function classifyValidation(field: unknown, flow: AuthFlow): AuthErrorKind {
  if (flow === 'passkey') return 'passkey_failed' // the ceremony's token lapsed: restart it (handler/webauthn.go:242-245)
  if (flow !== 'invite' && flow !== 'reset' && flow !== 'change') return 'server'
  // On `change` the same field says the tenant's rules and the temporary password reused.
  if (field === 'password') return 'password_policy'
  if (flow === 'invite' && (field === 'token' || field === 'tenant_slug')) return 'invite_invalid'
  return 'server' // field `body`: our request, not the user's link or password
}

export function classifyAuthError(err: unknown, flow: AuthFlow): AuthErrorKind {
  const res = responseOf(err)
  if (!res) return classifyWithoutResponse(err, flow)
  const body = bodyOf(res)

  switch (res.status) {
    case 400:
      return classifyValidation(body.field, flow)
    case 401:
      return classifyUnauthorized(res.data, flow)
    case 403:
      if (body.type === 'MFA_ENROLLMENT_REQUIRED') return 'mfa_enrollment_required'
      if (body.type === 'ACCOUNT_NOT_ACTIVE') return 'account_not_active'
      return 'server'
    case 404:
      return flow === 'passkey' ? 'passkey_none' : 'server'
    case 409:
      return 'method_unavailable'
    case 410:
      return flow === 'reset' ? 'reset_expired' : 'server'
    case 429:
      // Only the lock is JSON with this message (handler.go:101-104). The IP limiter answers text.
      return body.message === 'account temporarily locked' ? 'locked' : 'rate_limited'
    case 501:
      return flow === 'passkey' ? 'passkey_off' : 'server'
    default:
      return 'server'
  }
}

// A timer holds at most 2^31-1 ms; a longer one fires at once, and the button would come back.
const MAX_WAIT_SECONDS = Math.floor(2_147_483_647 / 1000)

/**
 * The `Retry-After` seconds of a response; callers show `?? 60`. Null for anything but an integer. Kept
 * between 1 (a `0` would read "0 seconds" and hold nothing) and what a timer can wait.
 */
export function retryAfterSeconds(err: unknown): number | null {
  const headers = responseOf(err)?.headers as Record<string, unknown> | undefined
  const raw = String(headers?.['retry-after'] ?? '').trim()
  return /^\d+$/.test(raw) ? Math.min(Math.max(Number(raw), 1), MAX_WAIT_SECONDS) : null
}

/**
 * The reference to show beside a failure: the correlation id of a `server` fault, and null for every
 * other kind, whatever the body carries. Only `writeError` bodies have an id, so a passkey 401 has one
 * and a 404 does not, and a reset 401 has one and a 410 does not. Showing it there would tell an
 * unknown account from a known one with no passkey on screen, and undo PF-12. Spec §4.4 has it on the
 * 5xx row alone, which is why this takes the kind and no other helper exposes the id.
 */
export function authReference(err: unknown, kind: AuthErrorKind): string | null {
  if (kind !== 'server') return null
  const res = responseOf(err)
  const id = res ? bodyOf(res).correlation_id : null
  return typeof id === 'string' && id !== '' ? id : null
}
