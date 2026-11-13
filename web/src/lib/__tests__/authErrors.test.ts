import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import i18n from 'i18next'

import arAuth from '../../../public/locales/ar/auth.json'
import {
  authReference,
  classifyAuthError,
  retryAfterSeconds,
  type AuthErrorKind,
  type AuthFlow,
} from '../authErrors'
import { authBody as b, axiosFailure as fail, axiosNetworkFailure, CORRELATION_ID } from '@/test/authFixtures'

const domError = (name: string) => new DOMException('The operation failed.', name)

type Row = [description: string, err: unknown, flow: AuthFlow, kind: AuthErrorKind]

const noResponse: Row[] = [
  ['no response, login', axiosNetworkFailure, 'login', 'network'],
  ['no response, MFA', axiosNetworkFailure, 'mfa', 'network'],
  ['no response, reset', axiosNetworkFailure, 'reset', 'network'],
  ['no response, invite', axiosNetworkFailure, 'invite', 'network'],
  ['no response, change', axiosNetworkFailure, 'change', 'network'],
  ['no response during a passkey post stays a network failure', axiosNetworkFailure, 'passkey', 'network'],
  ['NotAllowedError on passkey', domError('NotAllowedError'), 'passkey', 'passkey_cancelled'],
  ['NotAllowedError from the picker, on any flow', domError('NotAllowedError'), 'mfa', 'passkey_cancelled'],
  ['AbortError on passkey', domError('AbortError'), 'passkey', 'passkey_cancelled'],
  ['SecurityError on passkey (PF-12)', domError('SecurityError'), 'passkey', 'passkey_failed'],
  ['InvalidStateError on passkey (PF-12)', domError('InvalidStateError'), 'passkey', 'passkey_failed'],
  ['any other exception on passkey', new TypeError('x is not a function'), 'passkey', 'passkey_failed'],
  ['nothing at all on passkey', undefined, 'passkey', 'passkey_failed'],
  ['an exception outside passkey', new Error('boom'), 'login', 'network'],
  ['nothing at all outside passkey', null, 'login', 'network'],
]

const unauthorized: Row[] = [
  ['401 on login', fail(401, b.unauthorized), 'login', 'invalid'],
  ['401 on MFA', fail(401, b.unauthorized), 'mfa', 'code_invalid'],
  ['401 on passkey (PF-12: not "check your password")', fail(401, b.unauthorized), 'passkey', 'passkey_none'],
  ['401 on reset, an unknown token (PF-4)', fail(401, b.unauthorized), 'reset', 'reset_expired'],
  ['401 on invite, which the handler never sends', fail(401, b.unauthorized), 'invite', 'server'],
  ['unsigned proxy on login: an outage, not bad credentials', fail(401, b.gatewayUnsigned), 'login', 'server'],
  ['bad signature on login', fail(401, b.gatewayBadSignature), 'login', 'server'],
  ['unsigned proxy on MFA', fail(401, b.gatewayUnsigned), 'mfa', 'server'],
  ['unsigned proxy on passkey', fail(401, b.gatewayUnsigned), 'passkey', 'server'],
  ['unsigned proxy on reset', fail(401, b.gatewayUnsigned), 'reset', 'server'],
  // One generic 401 for an unknown, expired, used or burned change token (handler/password_change.go).
  ['401 on change, a dead change token', fail(401, b.unauthorized), 'change', 'change_expired'],
  ['unsigned proxy on change: an outage, not an expired sign-in', fail(401, b.gatewayUnsigned), 'change', 'server'],
]

const forbidden: Row[] = [
  ['403 enrolment required', fail(403, b.mfaEnrollmentRequired), 'login', 'mfa_enrollment_required'],
  ['403 not active, passkey finish', fail(403, b.accountNotActive), 'passkey', 'account_not_active'],
  ['403 not active, MFA verify (suspended mid-challenge)', fail(403, b.accountNotActive), 'mfa', 'account_not_active'],
  ['403 not active, password', fail(403, b.accountNotActive), 'login', 'account_not_active'],
  ['any other 403', fail(403, { type: 'FORBIDDEN', message: 'permission denied' }), 'login', 'server'],
]

const passkeyOnly: Row[] = [
  ['404 on passkey', fail(404, b.passkeyNone), 'passkey', 'passkey_none'],
  ['404 elsewhere', fail(404, b.passkeyNone), 'login', 'server'],
  ['501 on passkey', fail(501, b.passkeyNotConfigured), 'passkey', 'passkey_off'],
  ['501 elsewhere', fail(501, b.passkeyNotConfigured), 'login', 'server'],
  ['400 on passkey: the ceremony lapsed, restart it', fail(400, b.passkeySessionInvalid), 'passkey', 'passkey_failed'],
]

const conflictAndGone: Row[] = [
  ['409 on an MFA start', fail(409, b.methodUnavailable), 'mfa', 'method_unavailable'],
  ['410 on reset', fail(410, b.resetGone), 'reset', 'reset_expired'],
  ['410 elsewhere', fail(410, b.resetGone), 'login', 'server'],
  ['410 on change, which the handler never sends', fail(410, b.resetGone), 'change', 'server'],
]

const limited: Row[] = [
  ['locked', fail(429, b.locked), 'login', 'locked'],
  ['IP limiter, text body', fail(429, b.ipLimited), 'login', 'rate_limited'],
  ['IP limiter on MFA verify', fail(429, b.ipLimited), 'mfa', 'rate_limited'],
  ['IP limiter on passkey', fail(429, b.ipLimited), 'passkey', 'rate_limited'],
  ['IP limiter on reset', fail(429, b.ipLimited), 'reset', 'rate_limited'],
  ['IP limiter on invite', fail(429, b.ipLimited), 'invite', 'rate_limited'],
  ['IP limiter on change', fail(429, b.ipLimited), 'change', 'rate_limited'],
  ['tenant limiter, JSON', fail(429, b.tenantLimited), 'login', 'rate_limited'],
  ['Kong, JSON', fail(429, b.kongLimited), 'login', 'rate_limited'],
]

const validation: Row[] = [
  ['invite: missing token', fail(400, b.inviteTokenRequired), 'invite', 'invite_invalid'],
  ['invite: bad or expired token', fail(400, b.inviteTokenFailed), 'invite', 'invite_invalid'],
  ['invite: unknown tenant', fail(400, b.inviteTenantUnknown), 'invite', 'invite_invalid'],
  ['invite: password length', fail(400, b.passwordLength), 'invite', 'password_policy'],
  ['invite: password mix', fail(400, b.passwordMix), 'invite', 'password_policy'],
  ['invite: a broken body is our fault, not the link', fail(400, b.invalidBody), 'invite', 'server'],
  ['reset: password length', fail(400, b.passwordLength), 'reset', 'password_policy'],
  ['reset: password mix', fail(400, b.passwordMix), 'reset', 'password_policy'],
  ['reset: a broken body', fail(400, b.invalidBody), 'reset', 'server'],
  ['change: password length', fail(400, b.passwordLength), 'change', 'password_policy'],
  ['change: password mix', fail(400, b.passwordMix), 'change', 'password_policy'],
  // The same field and the same kind as a policy refusal: the page cannot tell them apart.
  ['change: the temporary password reused', fail(400, b.passwordSameAsTemporary), 'change', 'password_policy'],
  ['change: a broken body is our fault, not their password', fail(400, b.invalidBody), 'change', 'server'],
  ['login: a broken body', fail(400, b.invalidBody), 'login', 'server'],
  ['MFA: a broken body', fail(400, b.invalidBody), 'mfa', 'server'],
]

const serverFaults: Row[] = [
  ['500 on login (policy store, LDAP down)', fail(500, b.internal), 'login', 'server'],
  ['500 on passkey finish (a failed assertion is a 500)', fail(500, b.internal), 'passkey', 'server'],
  ['500 on MFA', fail(500, b.internal), 'mfa', 'server'],
  ['500 on reset', fail(500, b.internal), 'reset', 'server'],
  ['500 on invite', fail(500, b.internal), 'invite', 'server'],
  ['500 on change', fail(500, b.internal), 'change', 'server'],
  ['502 with an empty body from the edge', fail(502, ''), 'login', 'server'],
]

describe('classifyAuthError', () => {
  it.each([
    ...noResponse,
    ...unauthorized,
    ...forbidden,
    ...passkeyOnly,
    ...conflictAndGone,
    ...limited,
    ...validation,
    ...serverFaults,
  ])('%s', (_description, err, flow, kind) => {
    expect(classifyAuthError(err, flow)).toBe(kind)
  })

  it('says the same thing for an unknown account and a known one without a passkey (PF-12)', () => {
    expect(classifyAuthError(fail(401, b.unauthorized), 'passkey')).toBe(classifyAuthError(fail(404, b.passkeyNone), 'passkey'))
  })
})

describe('retryAfterSeconds', () => {
  it.each([
    ['30', 30],
    [' 7 ', 7],
    ['soon', null],
    ['1.5', null],
    ['-1', null],
    ['Wed, 21 Oct 2026 07:28:00 GMT', null],
    ['', null],
    // Kept to what a timer can wait: 0 holds a second, and past 2^31-1 ms setTimeout fires at once.
    ['0', 1],
    ['99999999999', 2_147_483],
  ])('reads %j as %j', (value, expected) => {
    expect(retryAfterSeconds(fail(429, b.ipLimited, { 'retry-after': value }))).toBe(expected)
  })

  it('is null without the header, without a response, and without an error', () => {
    expect(retryAfterSeconds(fail(429, b.locked))).toBeNull()
    expect(retryAfterSeconds(axiosNetworkFailure)).toBeNull()
    expect(retryAfterSeconds(undefined)).toBeNull()
  })
})

// `tsc` holds this list to `AuthErrorKind`: a new kind without a row here does not compile.
const ENGLISH: Record<Exclude<AuthErrorKind, 'rate_limited'>, string> = {
  invalid: 'Check your tenant, email and password, and try again.',
  locked: 'This account is locked for up to 15 minutes after too many failed attempts. Try again later.',
  // No administrator can enrol a factor for someone (PF-17): what one can do is change the policy.
  mfa_enrollment_required:
    "Your organization requires two-step verification, and this account has no second step set up, so it can't sign in. An administrator can let it in by changing the organization's two-step verification policy.",
  account_not_active: "This account isn't active. Ask your administrator.",
  passkey_none: "We couldn't find a passkey for this tenant and email. Sign in with your password, then add one in My settings.",
  passkey_off: "Passkeys aren't turned on for this SeDoc. Sign in with your password.",
  passkey_cancelled: 'Passkey sign-in was cancelled.',
  passkey_failed: "That passkey didn't work. Try again, or sign in with your password.",
  code_invalid: "That code didn't work. Check it and try again.",
  method_unavailable: "That method isn't available right now. Choose another.",
  reset_expired: 'This reset link has expired or was already used.',
  change_expired: 'This sign-in has expired. Sign in again.',
  invite_invalid: 'This activation link is invalid, expired or already used. Ask your administrator for help.',
  password_policy: "That password doesn't meet the rules below.",
  server: "SeDoc couldn't sign you in right now. Try again in a moment.",
  network: "Can't reach SeDoc. Check your connection and try again.",
}

describe('authReference', () => {
  /** Everything a sign-in page can show about a failure. */
  const shown = (err: unknown, flow: AuthFlow) => {
    const kind = classifyAuthError(err, flow)
    return { kind, reference: authReference(err, kind) }
  }

  it('gives the id of a server fault', () => {
    expect(shown(fail(500, b.internal), 'login')).toEqual({ kind: 'server', reference: CORRELATION_ID })
  })

  // The 401 body carries an id and the 404 and 410 bodies do not, so a reference would tell them apart.
  it('shows the same for an unknown account and a known one without a passkey (PF-12)', () => {
    const unknown = shown(fail(401, b.unauthorized), 'passkey')
    expect(unknown).toEqual(shown(fail(404, b.passkeyNone), 'passkey'))
    expect(unknown).toEqual({ kind: 'passkey_none', reference: null })
  })

  it('shows the same for an unknown reset token and a used or expired one', () => {
    const unknown = shown(fail(401, b.unauthorized), 'reset')
    expect(unknown).toEqual(shown(fail(410, b.resetGone), 'reset'))
    expect(unknown).toEqual({ kind: 'reset_expired', reference: null })
  })

  it('shows the same for every bad change token: the one generic 401', () => {
    expect(shown(fail(401, b.unauthorized), 'change')).toEqual({ kind: 'change_expired', reference: null })
  })

  const otherKinds = [...Object.keys(ENGLISH), 'rate_limited'].filter((k) => k !== 'server') as AuthErrorKind[]

  it.each(otherKinds)('gives %s no reference, even when the body carries an id', (kind) => {
    expect(authReference(fail(401, b.unauthorized), kind)).toBeNull()
  })

  it.each([
    ['a text body', fail(401, b.gatewayUnsigned)],
    ['an { error } body', fail(500, b.resetGone)],
    ['an empty id', fail(500, { ...b.internal, correlation_id: '' })],
    ['an id that is not a string', fail(500, { ...b.internal, correlation_id: 7 })],
    ['no response', axiosNetworkFailure],
    ['no error', undefined],
  ])('is null for a server fault with %s', (_description, err) => {
    expect(authReference(err, 'server')).toBeNull()
  })
})

describe('auth:error catalogue', () => {
  beforeAll(() => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
  })
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it.each(Object.entries(ENGLISH))('error.%s reads the agreed English', (kind, sentence) => {
    expect(i18n.t(`auth:error.${kind}`)).toBe(sentence)
  })

  it.each(Object.keys(ENGLISH))('error.%s has its own Arabic', (kind) => {
    const text = i18n.t(`auth:error.${kind}`, { lng: 'ar' })
    expect(text).not.toBe(ENGLISH[kind as keyof typeof ENGLISH])
    expect(text).toMatch(/[\u0600-\u06FF]/)
  })

  it('keeps the two strings that are not kinds', () => {
    expect(i18n.t('auth:error.mfa_expired')).toBe('Your sign-in took too long or had too many tries. Start again.')
    // `<0>` is the `<bdi dir="ltr">` AuthAlert renders the id in, through <Trans>.
    expect(i18n.t('auth:error.reference', { id: 'abc' })).toBe('Reference: <0>abc</0>')
    expect(i18n.t('auth:error.reference', { id: 'abc', lng: 'ar' })).toContain('abc')
  })

  it('reads error.invalid in the spec §8 Arabic', () => {
    expect(i18n.t('auth:error.invalid', { lng: 'ar' })).toBe('تحقَّق من المؤسسة والبريد الإلكتروني وكلمة المرور، ثم أعد المحاولة.')
  })

  it.each([
    [1, 'Too many sign-in attempts from this network. Try again in 1 second.'],
    [30, 'Too many sign-in attempts from this network. Try again in 30 seconds.'],
    [1200, 'Too many sign-in attempts from this network. Try again in 1,200 seconds.'],
  ])('error.rate_limited for %i in English', (count, sentence) => {
    expect(i18n.t('auth:error.rate_limited', { count })).toBe(sentence)
  })

  it.each([
    [0, '0 ثانية'],
    [1, 'ثانية واحدة'],
    [2, 'ثانيتين'],
    [3, '3 ثوانٍ'],
    [10, '10 ثوانٍ'],
    [11, '11 ثانية'],
    [60, '60 ثانية'],
    [100, '100 ثانية'],
  ])('error.rate_limited for %i in Arabic', (count, seconds) => {
    expect(i18n.t('auth:error.rate_limited', { count, lng: 'ar' })).toContain(`بعد ${seconds}.`)
  })
})
