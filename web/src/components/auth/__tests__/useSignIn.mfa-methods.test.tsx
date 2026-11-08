// The second factor, method by method: which route each code goes to, what a refusal says for each,
// a 5xx after the server spent the session, sending a code again, the 20 s bound on the start calls
// and the session check, and answers that arrive after the picker was left.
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

import { verifyMFA, verifyRecoveryCode } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP, verifyEmailOTP,
  verifyPushChallenge, verifySMSOTP,
} from '@/api/mfa'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { CORRELATION_ID, authBody, axiosFailure } from '@/test/authFixtures'
import type { SignInController } from '../useSignIn'
import { METHOD, challenged, hook } from './signInHarness'

const verify = (c: () => SignInController, code: string) => act(async () => { await c().verifyCode(code) })
const pick = (c: () => SignInController, m: keyof typeof METHOD) => act(async () => { await c().pickMethod(METHOD[m]) })
const resend = (c: () => SignInController) => act(async () => { await c().resendCode() })
const unauthorized = () => axiosFailure(401, authBody.unauthorized)
// What axios rejects with when the `timeout` passes: no response, code ECONNABORTED.
const timedOut = { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 20000ms exceeded' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([METHOD.totp])
  vi.mocked(startEmailOTP).mockResolvedValue(undefined)
  vi.mocked(startSMSOTP).mockResolvedValue(undefined)
  localStorage.clear()
})

describe('useSignIn MFA: each code to its own route', () => {
  it('a texted code goes to the SMS route, never the email one', async () => {
    vi.mocked(verifySMSOTP).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.sms])
    await pick(c, 'sms')
    expect(startSMSOTP).toHaveBeenCalledWith('tok')
    await verify(c, '0000')
    expect(verifySMSOTP).toHaveBeenCalledWith('tok', '0000')
    expect(verifyEmailOTP).not.toHaveBeenCalled()
    expect(verifyMFA).not.toHaveBeenCalled()
  })
})

describe('useSignIn MFA: what a refused code says', () => {
  it('an authenticator code may have been right and used before: wait for the next one', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().alert).toEqual({ kind: 'totp_refused', reference: null })
  })

  it.each([
    ['email', verifyEmailOTP],
    ['sms', verifySMSOTP],
  ] as const)('an %s code that can\'t be waited out keeps the plain refusal', async (m, route) => {
    vi.mocked(route).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD[m]])
    await pick(c, m)
    await verify(c, '123456')
    expect(c().alert).toEqual({ kind: 'code_invalid', reference: null })
  })

  it('so does a recovery code', async () => {
    vi.mocked(verifyRecoveryCode).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    act(() => c().goTo('mfa-recovery', 'mfa-use-recovery'))
    await act(async () => { await c().verifyRecovery('ABCDEFGH') })
    expect(c().alert).toEqual({ kind: 'code_invalid', reference: null })
  })
})

describe('useSignIn MFA: a 5xx from a verify (server review C1)', () => {
  it('when the server already spent the session, ends the challenge as the server\'s fault', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(500, authBody.internal))
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
    expect(c().chosen).toBeNull()
  })

  it('a recovery code\'s 5xx is checked the same way', async () => {
    vi.mocked(verifyRecoveryCode).mockRejectedValue(axiosFailure(503, authBody.internal))
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [])
    act(() => c().goTo('mfa-recovery', 'mfa-use-recovery'))
    await act(async () => { await c().verifyRecovery('ABCDEFGH') })
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('server')
  })

  it('a check that fails too leaves the server\'s fault on the step', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(500, authBody.internal))
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(axiosFailure(500, authBody.internal))
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('mfa-verify')
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
  })

  it('push asks nothing: its verify never spends the session', async () => {
    vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
    vi.mocked(verifyPushChallenge).mockRejectedValue(axiosFailure(500, authBody.internal))
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.push])
    await pick(c, 'push')
    await verify(c, '')
    expect(listEnrolledMethodsByMFASession).not.toHaveBeenCalled()
    expect(c().alert?.kind).toBe('server')
  })
})

describe('useSignIn MFA: sending a code again (server review C2)', () => {
  it.each([
    ['email', startEmailOTP, 'email_resent'],
    ['sms', startSMSOTP, 'sms_resent'],
  ] as const)('%s: starts again on the same token, says so, and costs no try', async (m, start, note) => {
    vi.mocked(verifyEmailOTP).mockRejectedValue(unauthorized())
    vi.mocked(verifySMSOTP).mockRejectedValue(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD[m]])
    await pick(c, m)
    await verify(c, '111111')
    await resend(c)
    expect(start).toHaveBeenCalledTimes(2)
    expect(start).toHaveBeenLastCalledWith('tok')
    expect(c().step).toBe('mfa-verify')
    expect(c().alert).toEqual({ kind: note, reference: null })
    await verify(c, '222222')
    expect(c().step).toBe('mfa-verify') // two tries spent, not three
  })

  it('a resend on a session that ended goes back to the first step', async () => {
    vi.mocked(startEmailOTP).mockResolvedValueOnce(undefined).mockRejectedValueOnce(unauthorized())
    const { c } = hook()
    await challenged(c, [METHOD.email])
    await pick(c, 'email')
    await resend(c)
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('mfa_expired')
  })

  it('does nothing for the authenticator app', async () => {
    const { c } = hook()
    await challenged(c, [])
    await resend(c)
    expect(startEmailOTP).not.toHaveBeenCalled()
    expect(startSMSOTP).not.toHaveBeenCalled()
    expect(c().alert).toBeNull()
  })
})

describe('useSignIn MFA: the 20 s bound (server review C4)', () => {
  it('a start that times out reads as a network failure and frees the picker', async () => {
    vi.mocked(startEmailOTP).mockRejectedValue(timedOut)
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'email')
    expect(c().alert?.kind).toBe('network')
    expect(c().pending).toBe(false)
    expect(c().step).toBe('mfa-picker')
    await pick(c, 'totp')
    expect(c().step).toBe('mfa-verify')
  })

  it('a session check that times out after a refused code says so and marks the code spent', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(timedOut)
    const { c } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().alert).toEqual({ kind: 'network', reference: null, codeRefused: true })
    expect(c().pending).toBe(false)
  })
})

describe('useSignIn MFA: answers after the picker was left', () => {
  it('a start answered after Back opens no code step', async () => {
    let sent: (v: undefined) => void = () => {}
    vi.mocked(startEmailOTP).mockReturnValue(new Promise((r) => { sent = r }))
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    let late: Promise<void> = Promise.resolve()
    await act(async () => { late = c().pickMethod(METHOD.email) })
    act(() => c().back())
    await act(async () => { sent(undefined); await late })
    expect(c().step).toBe('password')
    expect(c().chosen).toBeNull()
    expect(c().pending).toBe(false)
  })

  it('a start that fails after Back leaves the password step alone', async () => {
    let fail: (e: unknown) => void = () => {}
    vi.mocked(startEmailOTP).mockReturnValue(new Promise((_, r) => { fail = r }))
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    let late: Promise<void> = Promise.resolve()
    await act(async () => { late = c().pickMethod(METHOD.email) })
    act(() => c().back())
    await act(async () => { fail(axiosFailure(409, authBody.methodUnavailable)); await late })
    expect(c().step).toBe('password')
    expect(c().alert).toBeNull()
  })

  it('a passkey that fails after Back shows nothing on the password step', async () => {
    let fail: (e: unknown) => void = () => {}
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockReturnValue(new Promise((_, r) => { fail = r }))
    const { c } = hook()
    await challenged(c, [METHOD.passkey, METHOD.totp])
    let late: Promise<void> = Promise.resolve()
    await act(async () => { late = c().pickMethod(METHOD.passkey) })
    act(() => c().back())
    await act(async () => { fail(new DOMException('cancelled', 'NotAllowedError')); await late })
    expect(c().step).toBe('start') // passkeys usable: the password was typed from the start step
    expect(c().alert).toBeNull()
    expect(c().pending).toBe(false)
  })
})
