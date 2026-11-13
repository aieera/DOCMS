import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/mocks/server'

const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

import { api } from '../client'
import { acceptInvite, changeRequiredPassword, forgotPassword, login, resetPassword, verifyMFA, verifyRecoveryCode } from '../auth'
import {
  listEnrolledMethodsByMFASession,
  startEmailOTP,
  startPushChallenge,
  startSMSOTP,
  verifyEmailOTP,
  verifyPushChallenge,
  verifySMSOTP,
} from '../mfa'
import { loginWithPasskey } from '../webauthn'
import { authReference, classifyAuthError, retryAfterSeconds } from '@/lib/authErrors'
import { useAuthStore } from '@/store/authStore'
import { authBody, CORRELATION_ID } from '@/test/authFixtures'

const user = { id: 'u-1', email: 'a@x', role: 'member', tenant_id: 't-1' }
const SECRET = 'sess-secret-do-not-keep'

/** Answers `path` with `reply` and records the JSON bodies it received. */
function answer(path: string, reply: () => Response) {
  const bodies: unknown[] = []
  server.use(
    http.post(`*/api/v1${path}`, async ({ request }) => {
      bodies.push(await request.json())
      return reply()
    }),
  )
  return bodies
}

beforeEach(() => {
  toastError.mockClear()
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false, isHydrating: false, hydrationPromise: null })
})
afterEach(() => vi.unstubAllGlobals())

describe('the new calls send what the strict handlers decode', () => {
  it('verifyRecoveryCode posts mfa_session_token and recovery_code and drops session_token', async () => {
    const bodies = answer('/auth/mfa/recovery', () =>
      HttpResponse.json({ session_token: SECRET, expires_at: '2026-11-07T10:00:00Z', user }),
    )
    const data = await verifyRecoveryCode('mfa-token', 'ABCDEFGH')
    expect(bodies).toEqual([{ mfa_session_token: 'mfa-token', recovery_code: 'ABCDEFGH' }])
    expect(data).not.toHaveProperty('session_token')
    expect(JSON.stringify(data)).not.toContain(SECRET)
    expect(data.user).toEqual(user)
  })

  it('forgotPassword posts email and tenant_slug and returns the generic message', async () => {
    const message = 'If an account is registered with this email, a reset link has been sent.'
    const bodies = answer('/auth/forgot-password', () => HttpResponse.json({ message }))
    await expect(forgotPassword('acme', 'a@b.co')).resolves.toEqual({ message })
    expect(bodies).toEqual([{ email: 'a@b.co', tenant_slug: 'acme' }])
  })

  it('resetPassword posts token and new_password and resolves on 204', async () => {
    const bodies = answer('/auth/reset-password', () => new HttpResponse(null, { status: 204 }))
    await expect(resetPassword('tok', 'Abcdefghij1!')).resolves.toBeUndefined()
    expect(bodies).toEqual([{ token: 'tok', new_password: 'Abcdefghij1!' }])
  })
})

describe('the forced change of an administrator-set password', () => {
  it('changeRequiredPassword posts token and new_password, returns the user and drops session_token', async () => {
    const bodies = answer('/auth/password/change-required', () =>
      HttpResponse.json({ session_token: SECRET, expires_at: '2026-11-07T10:00:00Z', user }),
    )
    const data = await changeRequiredPassword('t-1.abc', 'Abcdefghij1!')
    expect(bodies).toEqual([{ token: 't-1.abc', new_password: 'Abcdefghij1!' }])
    expect(data).not.toHaveProperty('session_token')
    expect(JSON.stringify(data)).not.toContain(SECRET)
    expect(data.user).toEqual(user)
  })

  it('a 401 is the page\'s to read: no toast, and the session of a signed-out visitor is left alone', async () => {
    answer('/auth/password/change-required', () => HttpResponse.json(authBody.unauthorized, { status: 401 }))
    await expect(changeRequiredPassword('t-1.abc', 'Abcdefghij1!')).rejects.toMatchObject({ response: { status: 401 } })
    expect(toastError).not.toHaveBeenCalled()
  })

  // The sign-in routes answer 200 with the flag and the token instead of a session: the wire shape the
  // machine reads. Nothing here may drop it.
  it.each([
    ['login', '/auth/login', () => login('a@b.co', 'temporary', 'acme')],
    ['verifyMFA', '/auth/mfa/verify', () => verifyMFA('m', '123456')],
    ['verifyRecoveryCode', '/auth/mfa/recovery', () => verifyRecoveryCode('m', 'ABCDEFGH')],
    ['verifyEmailOTP', '/auth/mfa/email/verify', () => verifyEmailOTP('m', '123456')],
    ['verifySMSOTP', '/auth/mfa/sms/verify', () => verifySMSOTP('m', '123456')],
    ['verifyPushChallenge', '/auth/mfa/push/verify', () => verifyPushChallenge('m', 'c', 'a.b')],
  ] as const)('%s hands the change token on', async (_name, path, call) => {
    answer(path, () => HttpResponse.json({ password_change_required: true, password_change_token: 't-1.abc' }))
    await expect(call()).resolves.toEqual({ password_change_required: true, password_change_token: 't-1.abc' })
  })
})

describe('one failure, one report: the page reports, the interceptor stays quiet', () => {
  const calls: [string, string, () => Promise<unknown>][] = [
    ['acceptInvite', '/auth/accept-invite', () => acceptInvite('acme', 'tok', 'Abcdefghij1!')],
    ['verifyMFA', '/auth/mfa/verify', () => verifyMFA('m', '123456')],
    ['verifyRecoveryCode', '/auth/mfa/recovery', () => verifyRecoveryCode('m', 'ABCDEFGH')],
    ['forgotPassword', '/auth/forgot-password', () => forgotPassword('acme', 'a@b.co')],
    ['resetPassword', '/auth/reset-password', () => resetPassword('tok', 'Abcdefghij1!')],
    ['changeRequiredPassword', '/auth/password/change-required', () => changeRequiredPassword('tok', 'Abcdefghij1!')],
    ['listEnrolledMethodsByMFASession', '/auth/mfa/methods', () => listEnrolledMethodsByMFASession('m')],
    ['startEmailOTP', '/auth/mfa/email/start', () => startEmailOTP('m')],
    ['verifyEmailOTP', '/auth/mfa/email/verify', () => verifyEmailOTP('m', '123456')],
    ['startSMSOTP', '/auth/mfa/sms/start', () => startSMSOTP('m')],
    ['verifySMSOTP', '/auth/mfa/sms/verify', () => verifySMSOTP('m', '123456')],
    ['startPushChallenge', '/auth/mfa/push/start', () => startPushChallenge('m')],
    ['verifyPushChallenge', '/auth/mfa/push/verify', () => verifyPushChallenge('m', 'c', 'a.b')],
    ['loginWithPasskey (begin)', '/auth/webauthn/login/begin', () => loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' })],
  ]

  it.each(calls)('%s: 500', async (_name, path, call) => {
    answer(path, () => HttpResponse.json(authBody.internal, { status: 500 }))
    await expect(call()).rejects.toMatchObject({ response: { status: 500 } })
    expect(toastError).not.toHaveBeenCalled()
  })

  it.each(calls)('%s: 429', async (_name, path, call) => {
    answer(path, () => new HttpResponse(authBody.ipLimited, { status: 429 }))
    await expect(call()).rejects.toMatchObject({ response: { status: 429 } })
    expect(toastError).not.toHaveBeenCalled()
  })

  it.each(calls)('%s: 400', async (_name, path, call) => {
    answer(path, () => HttpResponse.json(authBody.invalidBody, { status: 400 }))
    await expect(call()).rejects.toMatchObject({ response: { status: 400 } })
    expect(toastError).not.toHaveBeenCalled()
  })

  it('is not vacuous: the same 500 on a call without the flag does toast', async () => {
    answer('/auth/mfa/verify', () => HttpResponse.json(authBody.internal, { status: 500 }))
    await expect(api.post('/auth/mfa/verify', {})).rejects.toBeDefined()
    expect(toastError).toHaveBeenCalledTimes(1)
  })
})

describe('loginWithPasskey', () => {
  const options = { publicKey: { challenge: 'AAAA', allowCredentials: [] } }
  const stubGet = (get: () => Promise<unknown>) =>
    vi.stubGlobal('navigator', { ...navigator, credentials: { get } })

  beforeEach(() => {
    answer('/auth/webauthn/login/begin', () => HttpResponse.json({ options, session_token: 'wa' }))
  })

  const assertion = {
    id: 'cred',
    rawId: new Uint8Array([1]).buffer,
    type: 'public-key',
    response: {
      authenticatorData: new Uint8Array([1]).buffer,
      clientDataJSON: new Uint8Array([1]).buffer,
      signature: new Uint8Array([1]).buffer,
      userHandle: null,
    },
    getClientExtensionResults: () => ({}),
  }

  it('finish is quiet too: a failed assertion is the server\'s 500', async () => {
    stubGet(async () => assertion)
    answer('/auth/webauthn/login/finish', () => HttpResponse.json(authBody.internal, { status: 500 }))
    const err = await loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' }).catch((e: unknown) => e)
    expect(classifyAuthError(err, 'passkey')).toBe('server')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('hands the change token on from finish, and still drops session_token', async () => {
    stubGet(async () => assertion)
    answer('/auth/webauthn/login/finish', () =>
      HttpResponse.json({ password_change_required: true, password_change_token: 't-1.abc', session_token: SECRET }),
    )
    const data = await loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' })
    expect(data).toEqual({ password_change_required: true, password_change_token: 't-1.abc' })
  })

  it('reads a browser that returns no credential as a cancel', async () => {
    stubGet(async () => null)
    const err = await loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' }).catch((e: unknown) => e)
    expect(classifyAuthError(err, 'passkey')).toBe('passkey_cancelled')
  })

  it('reads the browser\'s NotAllowedError as a cancel', async () => {
    stubGet(async () => {
      throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')
    })
    const err = await loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' }).catch((e: unknown) => e)
    expect(classifyAuthError(err, 'passkey')).toBe('passkey_cancelled')
  })

  it('reads an origin the relying party refuses as a failure, not as "can\'t reach SeDoc"', async () => {
    stubGet(async () => {
      throw new DOMException('The relying party ID is not a registrable domain suffix.', 'SecurityError')
    })
    const err = await loginWithPasskey({ tenant_slug: 'acme', email: 'a@b.co' }).catch((e: unknown) => e)
    expect(classifyAuthError(err, 'passkey')).toBe('passkey_failed')
  })
})

describe('what a real axios rejection looks like to the classifier', () => {
  it('reads the IP limiter\'s text 429 and its Retry-After through the XHR adapter', async () => {
    answer('/auth/mfa/verify', () =>
      new HttpResponse(authBody.ipLimited, { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30' } }),
    )
    const err = await verifyMFA('m', '123456').catch((e: unknown) => e)
    expect(classifyAuthError(err, 'mfa')).toBe('rate_limited')
    expect(retryAfterSeconds(err)).toBe(30)
  })

  it('reads a writeError body and its correlation id', async () => {
    answer('/auth/reset-password', () => HttpResponse.json(authBody.internal, { status: 500 }))
    const err = await resetPassword('tok', 'Abcdefghij1!').catch((e: unknown) => e)
    const kind = classifyAuthError(err, 'reset')
    expect(kind).toBe('server')
    expect(authReference(err, kind)).toBe(CORRELATION_ID)
  })

  it('takes an unsigned proxy\'s text 401 for an outage, and H-24 still leaves the page alone', async () => {
    answer('/auth/mfa/verify', () => new HttpResponse(authBody.gatewayUnsigned, { status: 401 }))
    const err = await verifyMFA('m', '123456').catch((e: unknown) => e)
    expect(classifyAuthError(err, 'mfa')).toBe('server')
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })
})
