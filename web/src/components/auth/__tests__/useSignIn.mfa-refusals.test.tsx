// The second factor's refusals, on the auth service's real responses. Every MFA 401 is the same
// `ErrUnauthorized` body, whether the code was wrong, the session ended, or Redis or Postgres failed
// behind it, so a 401 is checked against the session (`POST /auth/mfa/methods`) before it reads as a
// wrong code. Also: push (PF-14), 409s, the picker's passkey on a deploy without passkeys, answers
// that arrive after the challenge was left, and the guard after a back-forward-cache restore.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/api/auth', () => ({ login: vi.fn(), verifyMFA: vi.fn(), verifyRecoveryCode: vi.fn() }))
vi.mock('@/api/mfa', () => ({
  listEnrolledMethodsByMFASession: vi.fn(),
  startEmailOTP: vi.fn(),
  startSMSOTP: vi.fn(),
  startPushChallenge: vi.fn(),
  verifyEmailOTP: vi.fn(),
  verifySMSOTP: vi.fn(),
  verifyPushChallenge: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import { login, verifyMFA } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, verifyEmailOTP, verifyPushChallenge,
} from '@/api/mfa'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { CORRELATION_ID, authBody, axiosFailure, axiosNetworkFailure, signedInUser } from '@/test/authFixtures'
import type { SignInController } from '../useSignIn'
import { METHOD, asPassword, challenged, hook } from './signInHarness'

const verify = (c: () => SignInController, code: string) => act(async () => { await c().verifyCode(code) })
const pick = (c: () => SignInController, m: keyof typeof METHOD) => act(async () => { await c().pickMethod(METHOD[m]) })
const unauthorized = () => axiosFailure(401, authBody.unauthorized)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([METHOD.totp])
  localStorage.clear()
})

describe('useSignIn MFA: a refused code is never sent twice (A M-1)', () => {
  it('says it again without sending, even from the closure a submit held before the page redrew', async () => {
    vi.mocked(verifyEmailOTP).mockRejectedValue(unauthorized())
    vi.mocked(startEmailOTP).mockResolvedValue(undefined)
    const { c } = hook()
    await challenged(c, [METHOD.email])
    await pick(c, 'email')
    const sameTurn = c().verifyCode
    await act(async () => { await sameTurn('123456') })
    await act(async () => { await sameTurn('123456') })
    expect(verifyEmailOTP).toHaveBeenCalledTimes(1)
    expect(c().alert).toEqual({ kind: 'code_invalid', reference: null })
    await verify(c, '654321')
    expect(verifyEmailOTP).toHaveBeenCalledTimes(2)
  })
})

describe('useSignIn MFA: a 401, checked against the session', () => {
  it('a session that is gone reads as expired after one try, not as a wrong code', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(listEnrolledMethodsByMFASession).toHaveBeenCalledWith('tok')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'mfa_expired', reference: null })
  })

  it('a database fault behind it reads as the server\'s, with the reference, never as a wrong code', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(axiosFailure(500, authBody.internal))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('mfa-verify')
    // The code was refused all the same (the 401 came first): the step clears it.
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID, codeRefused: true })
  })

  it('the probe failing to connect reads as a network failure', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(axiosNetworkFailure)
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().alert?.kind).toBe('network')
  })

  it('keeps the guard through the probe: no second code goes while it runs', async () => {
    let answer: (v: never) => void = () => {}
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockReturnValue(new Promise((r) => { answer = r }))
    const { c } = hook()
    await challenged(c, [])
    let first: Promise<void> = Promise.resolve()
    await act(async () => { first = c().verifyCode('111111') })
    expect(c().pending).toBe(true)
    await verify(c, '222222')
    expect(verifyMFA).toHaveBeenCalledTimes(1)
    await act(async () => { answer([] as never); await first })
    expect(c().pending).toBe(false)
    expect(c().alert?.kind).toBe('totp_refused')
  })
})

describe('useSignIn MFA: what is not a refused code', () => {
  it('a 500 on a live session is the server\'s, keeps the code and costs no try', async () => {
    vi.mocked(verifyMFA).mockRejectedValueOnce(axiosFailure(500, authBody.internal))
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '111111')
    expect(listEnrolledMethodsByMFASession).toHaveBeenCalledTimes(1)
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
    expect(c().alert?.codeRefused).toBeUndefined()
    await verify(c, '222222')
    await verify(c, '333333')
    expect(c().step).toBe('mfa-verify')
  })

  it('a text 401 is the gateway signature check in front of the service: the server\'s', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(401, authBody.gatewayBadSignature))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().alert?.kind).toBe('server')
    expect(listEnrolledMethodsByMFASession).not.toHaveBeenCalled()
  })

  it('a 429 from the IP limiter blocks for Retry-After and costs no try', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '20' }))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().alert).toEqual({ kind: 'rate_limited', count: 20 })
    expect(c().blockedUntil).not.toBeNull()
    expect(c().step).toBe('mfa-verify')
  })

  it('a suspended account ends the challenge: the session was spent before the check', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(403, authBody.accountNotActive))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'account_not_active', reference: null })
  })

  it('a success with no tenant id ends it too (H-1)', async () => {
    vi.mocked(verifyMFA).mockResolvedValue({ user: { ...signedInUser, tenant_id: '' } } as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('tenant_missing')
  })

  it('a 401 on a start is a session that ended', async () => {
    vi.mocked(startEmailOTP).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'email')
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('mfa_expired')
  })
})

describe('useSignIn MFA: push (PF-14)', () => {
  it('sends the challenge id with the plain ack, and a refusal is "not approved yet", uncounted', async () => {
    vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
    vi.mocked(verifyPushChallenge).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.push])
    await pick(c, 'push')
    expect(startPushChallenge).toHaveBeenCalledWith('tok')
    for (let i = 0; i < 4; i += 1) await verify(c, '')
    expect(verifyPushChallenge).toHaveBeenLastCalledWith('tok', 'ch-1', 'ack')
    expect(verifyPushChallenge).toHaveBeenCalledTimes(4)
    expect(c().step).toBe('mfa-verify')
    expect(c().alert).toEqual({ kind: 'push_pending', reference: null })
  })
})

describe('useSignIn MFA: a method that can\'t run here', () => {
  it('a 409 on the server\'s empty list (no TOTP secret) has nothing else to offer: the first step', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(409, authBody.mfaSecretMissing))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'method_unavailable', reference: null })
  })

  it('a 409 on a code returns to the picker without that method, focus on the first left', async () => {
    vi.mocked(startEmailOTP).mockResolvedValue(undefined)
    vi.mocked(verifyEmailOTP).mockRejectedValue(axiosFailure(409, authBody.methodUnavailable))
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'email')
    await verify(c, '123456')
    expect(c().step).toBe('mfa-picker')
    expect(c().methods).toEqual([METHOD.totp])
    expect(c().alert?.kind).toBe('method_unavailable')
    // Where focus lands (the first row left) is a page test: -login.mfa-codes.test.tsx.
  })

  it('a 501 on the picker\'s passkey turns passkeys off and drops the row', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(501, authBody.passkeyNotConfigured))
    const { c } = hook()
    await challenged(c, [METHOD.passkey, METHOD.totp])
    await pick(c, 'passkey')
    expect(c().passkeysUsable).toBe(false)
    expect(c().step).toBe('mfa-picker')
    expect(c().methods).toEqual([METHOD.totp])
    expect(c().alert?.kind).toBe('method_unavailable')
  })

  it('other passkey failures read as the passkey flow\'s (PF-12)', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'))
    const { c } = hook()
    await challenged(c, [METHOD.passkey, METHOD.totp])
    await pick(c, 'passkey')
    expect(c().alert?.kind).toBe('passkey_cancelled')
    expect(c().methods).toEqual([METHOD.passkey, METHOD.totp])
  })

  it('drops a method name it does not know', async () => {
    const { c } = hook()
    await challenged(c, [{ method: 'carrier-pigeon' as never, strength: 9 }, METHOD.totp])
    expect(c().methods).toEqual([METHOD.totp])
  })
})

describe('useSignIn MFA: after the challenge is left', () => {
  it('a late refusal changes nothing', async () => {
    let refuse: (e: unknown) => void = () => {}
    vi.mocked(verifyMFA).mockReturnValue(new Promise((_, r) => { refuse = r }))
    const { c } = hook()
    await challenged(c, [])
    let late: Promise<void> = Promise.resolve()
    await act(async () => { late = c().verifyCode('123456') })
    act(() => c().back())
    await act(async () => { refuse(unauthorized()); await late })
    expect(c().step).toBe('password')
    expect(c().alert).toBeNull()
    expect(c().pending).toBe(false)
    expect(listEnrolledMethodsByMFASession).not.toHaveBeenCalled()
  })

  it('leaving the picker drops the token: nothing more goes on it', async () => {
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    act(() => c().back())
    await pick(c, 'email')
    expect(startEmailOTP).not.toHaveBeenCalled()
    expect(c().methods).toEqual([])
  })
})

describe('useSignIn: the guard after a back-forward-cache restore', () => {
  it('a restored page frees the guard a success held; a plain page show does not', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook()
    await asPassword(c)
    expect(c().pending).toBe(true)
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })) })
    expect(c().pending).toBe(true)
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
    expect(c().pending).toBe(false)
    await asPassword(c)
    expect(login).toHaveBeenCalledTimes(2)
  })
})
