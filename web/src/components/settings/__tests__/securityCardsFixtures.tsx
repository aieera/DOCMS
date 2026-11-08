// The sessions, passkeys and other-methods parts of the Security section, against the auth service's
// real answers. Not a test file: the name keeps it out of the test glob, and the test files import it.
//
// Every shape and status below is copied from services/auth, never from a plan:
// - sessions: handler/endpoints.go:365-421, model/session.go:27-35 (`is_current`, never `current`),
//   repository/session_repo.go:79-85 (an unknown id is a quiet 204), :117-125 (newest activity first).
// - passkeys: handler/webauthn.go:41-117 (finish is a 201 with the view), :189-224 (list is a bare
//   array; a delete is a 204, or a 404 for an id the account doesn't have, repository/webauthn_repo.go:111-123).
// - methods: handler/mfa_methods.go:177-312, service/mfa_methods.go:116-212 (passkey, push and legacy
//   TOTP included, strongest first), service/mfa_enroll_verify.go (400 on field `code`, 409 with no
//   pending enrolment), handler.go:105-111 (409 METHOD_UNAVAILABLE).
import { http, HttpResponse } from 'msw'

import type { EnrolledMethod } from '@/api/mfa'
import type { SessionRow } from '@/api/auth'
import type { PasskeyView } from '@/api/webauthn'
import { CORRELATION_ID } from '@/test/authFixtures'
import { server } from '@/test/mocks/server'

const reported = { correlation_id: CORRELATION_ID }

export const cardBody = {
  // handler/endpoints.go:411-414.
  sessionIdInvalid: { type: 'INVALID_ARGUMENT', message: 'not a uuid', field: 'session_id', ...reported },
  // pkg/errors/errors.go:69, from repository/webauthn_repo.go:120.
  notFound: { type: 'NOT_FOUND', message: 'resource not found', ...reported },
  // handler/webauthn.go:238-241.
  passkeyNotConfigured: { error: 'passkey support not configured on this deploy (set SEDOC_WEBAUTHN_RPID)' },
  // service/mfa_enroll_verify.go:93, :115.
  enrollCodeInvalid: { type: 'INVALID_ARGUMENT', message: 'invalid code', field: 'code', ...reported },
  // service/mfa_enroll_verify.go:53.
  noPendingEmail: { type: 'CONFLICT', message: 'no pending email enrollment; enroll first', ...reported },
  // handler.go:105-111 for service/mfa_methods.go:225, :285.
  methodUnavailable: { type: 'METHOD_UNAVAILABLE', message: 'mfa: method unavailable', ...reported },
  // pkg/errors/errors.go:265-270.
  internal: { type: 'INTERNAL', message: 'internal error', ...reported },
} as const

export const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
export const MAC_FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:132.0) Gecko/20100101 Firefox/132.0'
export const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

// Session ids are uuids: the server answers 400 to anything else (handler/endpoints.go:411).
export const S1 = '0192f3a1-6c2e-7b4d-9a10-3f5e8d2c1b01'
export const S2 = '0192f3a1-6c2e-7b4d-9a10-3f5e8d2c1b02'
export const S3 = '0192f3a1-6c2e-7b4d-9a10-3f5e8d2c1b03'
export const IPV4 = '198.51.100.23'
export const IPV6 = '2001:db8:85a3::8a2e:370:7334'

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

export function session(id: string, over: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    ip_address: IPV4,
    user_agent: WINDOWS_CHROME,
    created_at: ago(3 * 24 * 60),
    last_activity_at: ago(5),
    expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
    is_current: false,
    ...over,
  }
}

/** This browser (macOS Firefox) and one other (Windows Chrome), newest activity first. */
export const TWO_SESSIONS = [
  session(S1, { user_agent: MAC_FIREFOX, ip_address: '203.0.113.7', last_activity_at: ago(0), is_current: true }),
  session(S2),
]

export function passkey(id: string, name: string, over: Partial<PasskeyView> = {}): PasskeyView {
  return {
    credential_id: id,
    name,
    aaguid: 'AAAAAAAAAAAAAAAAAAAAAA',
    transports: ['internal'],
    backup_eligible: true,
    backup_state: true,
    created_at: ago(30 * 24 * 60),
    last_used_at: ago(2 * 24 * 60),
    ...over,
  }
}

export const TWO_PASSKEYS = [
  passkey('cred-1', 'Work laptop'),
  passkey('cred-2', 'YubiKey at desk', {
    transports: ['usb', 'nfc'],
    backup_eligible: false,
    backup_state: false,
    last_used_at: undefined,
  }),
]

// service/mfa_methods.go:852-868.
function maskPhone(p: string) {
  return p.length < 4 ? '***' : `***${p.slice(-4)}`
}
function maskEmail(e: string) {
  const at = e.indexOf('@')
  if (at < 1) return '***'
  return at === 1 ? `${e[0]}***${e.slice(at)}` : `${e[0]}***${e.slice(at - 1)}`
}

/** Go's zero time.Time, as encoding/json writes it. */
export const ZERO_TIME = '0001-01-01T00:00:00Z'

// The masks of ada@x.test and +14155552671.
export const EMAIL_MASK = 'a***a@x.test'
export const PHONE_MASK = '***2671'
export const ALL_METHODS: EnrolledMethod[] = [
  { method: 'passkey', strength: 5 },
  { method: 'totp', strength: 4 },
  { method: 'push', strength: 3 },
  { method: 'email', strength: 2, destination: EMAIL_MASK },
  { method: 'sms', strength: 1, destination: PHONE_MASK },
]

type Reply = () => Response | Promise<Response>
type IdReply = (id: string) => Response | Promise<Response>
type BodyReply = (body: Record<string, unknown>) => Response | Promise<Response>

const noContent = () => new HttpResponse(null, { status: 204 })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CardsServer {
  sessions?: SessionRow[] | Reply
  revoke?: IdReply
  revokeAll?: Reply
  passkeys?: PasskeyView[] | Reply
  deletePasskey?: IdReply
  begin?: Reply
  finish?: BodyReply
  methods?: EnrolledMethod[] | null | Reply
  disableMethod?: IdReply
  enroll?: BodyReply
  verify?: BodyReply
  /** The sender fails after the row is written: pending, and a 500 (mfa_methods.go:227-238, :287-299). */
  enrollFailsAfterWrite?: boolean
}

/**
 * Installs the routes of the three parts and returns every call they received. A list given as an
 * array is the server's state: a sign-out, a removal or a registration changes what the next read
 * returns, as on the server. A function answers each read itself.
 */
export function mockSecurityCards(over: CardsServer = {}) {
  const calls = {
    sessionReads: 0,
    revoked: [] as string[],
    revokeAll: 0,
    passkeyReads: 0,
    deletedPasskeys: [] as string[],
    finish: [] as Record<string, unknown>[],
    methodReads: 0,
    disabled: [] as string[],
    enrolled: [] as { path: string; body: Record<string, unknown> }[],
  }
  let sessions: SessionRow[] | null = typeof over.sessions === 'function' ? null : [...(over.sessions ?? TWO_SESSIONS)]
  let passkeys: PasskeyView[] | null = typeof over.passkeys === 'function' ? null : [...(over.passkeys ?? [])]
  // `null`, not `[]`, is what the server sends for none: a nil slice (service/mfa_methods.go:131).
  let methods: EnrolledMethod[] | null =
    typeof over.methods === 'function' || !over.methods ? null : [...over.methods]
  const pending = new Map<'email' | 'sms', string>()

  server.use(
    http.get('*/api/v1/auth/sessions', () => {
      calls.sessionReads += 1
      if (typeof over.sessions === 'function') return over.sessions()
      // A nil slice when none is left (service/session.go:256): `null`, not `[]`.
      return HttpResponse.json({ sessions: sessions?.length ? sessions : null })
    }),
    http.post('*/api/v1/auth/sessions/revoke-all', () => {
      calls.revokeAll += 1
      if (over.revokeAll) return over.revokeAll()
      const before = sessions?.length ?? 0
      sessions = sessions?.filter((s) => s.is_current) ?? null
      return HttpResponse.json({ revoked: before - (sessions?.length ?? 0) })
    }),
    http.delete('*/api/v1/auth/sessions/:id', ({ params }) => {
      const id = String(params.id)
      calls.revoked.push(id)
      if (!UUID.test(id)) return HttpResponse.json(cardBody.sessionIdInvalid, { status: 400 })
      if (over.revoke) return over.revoke(id)
      sessions = sessions?.filter((s) => s.id !== id) ?? null
      return noContent()
    }),
    http.get('*/api/v1/auth/webauthn/credentials', () => {
      calls.passkeyReads += 1
      return typeof over.passkeys === 'function' ? over.passkeys() : HttpResponse.json(passkeys)
    }),
    http.delete('*/api/v1/auth/webauthn/credentials/:id', ({ params }) => {
      const id = String(params.id)
      calls.deletedPasskeys.push(id)
      if (over.deletePasskey) return over.deletePasskey(id)
      if (!passkeys?.some((p) => p.credential_id === id)) return HttpResponse.json(cardBody.notFound, { status: 404 })
      passkeys = passkeys.filter((p) => p.credential_id !== id)
      return noContent()
    }),
    http.post('*/api/v1/auth/webauthn/registration/begin', () =>
      over.begin ? over.begin() : HttpResponse.json(REGISTRATION_BEGIN),
    ),
    http.post('*/api/v1/auth/webauthn/registration/finish', async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      calls.finish.push(body)
      if (over.finish) return over.finish(body)
      const stored = passkey('cred-new', String(body.friendly_name), { last_used_at: undefined, created_at: ago(0) })
      passkeys = [...(passkeys ?? []), stored]
      // The 201 is built from a row with no CreatedAt and no RETURNING (webauthn_flows.go:234-245,
      // webauthn_repo.go:65-83): Go's zero time. The next read has the database's.
      return HttpResponse.json({ ...stored, created_at: ZERO_TIME }, { status: 201 })
    }),
    http.get('*/api/v1/auth/mfa/methods', () => {
      calls.methodReads += 1
      if (typeof over.methods === 'function') return over.methods()
      return HttpResponse.json({ methods: methods?.length ? methods : null })
    }),
    http.delete('*/api/v1/auth/mfa/methods/:method', ({ params }) => {
      const method = String(params.method)
      calls.disabled.push(method)
      if (over.disableMethod) return over.disableMethod(method)
      // service/mfa_methods.go:655-665: only user_mfa_methods rows change; totp, push and passkey stay.
      if (method === 'email' || method === 'sms') methods = methods?.filter((m) => m.method !== method) ?? null
      return noContent()
    }),
    ...['email/enroll', 'sms/enroll', 'email/enroll/verify', 'sms/enroll/verify'].map((path) =>
      http.post(`*/api/v1/auth/mfa/${path}`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        calls.enrolled.push({ path, body })
        const kind = path.startsWith('email') ? 'email' : 'sms'
        if (path.endsWith('verify')) {
          if (over.verify) return over.verify(body)
          // service/mfa_enroll_verify.go:46-54, :137-152: no pending row is a 409; a right code makes it active.
          const destination = pending.get(kind)
          if (destination === undefined) return HttpResponse.json(cardBody.noPendingEmail, { status: 409 })
          pending.delete(kind)
          const active: EnrolledMethod = { method: kind, strength: kind === 'email' ? 2 : 1, destination }
          methods = [...(methods ?? []), active].sort((a, b) => b.strength - a.strength)
          return noContent()
        }
        if (over.enroll) return over.enroll(body)
        // service/mfa_methods.go:228-233, :288-293: the row is upserted to `pending` before the code is
        // sent, so an active factor of this kind leaves the list (only `active` rows are read, :146-149).
        pending.set(kind, kind === 'email' ? maskEmail(String(body.email)) : maskPhone(String(body.phone)))
        methods = methods?.filter((m) => m.method !== kind) ?? null
        if (over.enrollFailsAfterWrite) return HttpResponse.json(cardBody.internal, { status: 500 })
        return noContent()
      }),
    ),
  )
  return calls
}

// handler/webauthn.go:41-61: the library's CredentialCreation, binary fields base64url.
export const REGISTRATION_BEGIN = {
  options: {
    publicKey: {
      challenge: 'AAAA',
      rp: { id: 'localhost', name: 'SeDoc' },
      user: { id: 'AAAA', name: 'a@x.test', displayName: 'Ada' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: [{ type: 'public-key', id: 'AAEC' }],
      timeout: 60000,
      attestation: 'none',
    },
  },
  session_token: 'wrapped-registration-session',
}
