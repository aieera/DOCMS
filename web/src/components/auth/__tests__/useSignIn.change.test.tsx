// The forced change of a password an administrator set (spec §6), in the sign-in machine: which of the
// four answers that can carry it opens the "Choose a new password" step and never a session, what the
// step sends, and how the token it holds lives and dies. What the step draws is in
// ChangePasswordStep.test.tsx.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/api/auth', () => ({
  login: vi.fn(),
  verifyMFA: vi.fn(),
  verifyRecoveryCode: vi.fn(),
  changeRequiredPassword: vi.fn(),
}))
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

import { changeRequiredPassword, login, verifyMFA, verifyRecoveryCode } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP, verifyEmailOTP,
  verifyPushChallenge, verifySMSOTP,
} from '@/api/mfa'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import {
  CORRELATION_ID, authBody, axiosFailure, axiosNetworkFailure, passwordChangeWith, signedInUser,
} from '@/test/authFixtures'
import type { SignInController } from '../useSignIn'
import { METHOD, T0, asPassword, asPasskey, challenged, hook } from './signInHarness'

const TOKEN = 'change-7f3a9c-do-not-leak'
const NEW_PASSWORD = 'Brand-new-Pass1!'

const verify = (c: () => SignInController, code: string) => act(async () => { await c().verifyCode(code) })
const pick = (c: () => SignInController, m: keyof typeof METHOD) => act(async () => { await c().pickMethod(METHOD[m]) })
const recover = (c: () => SignInController) => act(async () => { await c().verifyRecovery('ABCD-EFGH') })
const change = async (c: () => SignInController, password = NEW_PASSWORD, onRefused?: () => void) => {
  let outcome: string | undefined
  await act(async () => { outcome = await c().changePassword(password, onRefused) })
  return outcome
}

// The password step, answered with the change token.
async function passwordThenChange(c: () => SignInController, token: string | null = TOKEN) {
  vi.mocked(login).mockResolvedValueOnce(passwordChangeWith(token) as never)
  act(() => c().setEmail('alice@example.com'))
  await asPassword(c)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([METHOD.totp])
  vi.mocked(startEmailOTP).mockResolvedValue(undefined)
  vi.mocked(startSMSOTP).mockResolvedValue(undefined)
  vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
  localStorage.clear()
  sessionStorage.clear()
})

describe('useSignIn change: the four answers that carry the token', () => {
  it('a password sign-in opens the change step and signs nobody in', async () => {
    const { c, onSignedIn } = hook()
    let outcome: string | undefined
    vi.mocked(login).mockResolvedValueOnce(passwordChangeWith() as never)
    act(() => c().setEmail('alice@example.com'))
    await act(async () => { outcome = await c().signInWithPassword('temporary-Pass1!') })
    expect(outcome).toBe('change')
    expect(c().step).toBe('change-password')
    expect(c().alert).toBeNull()
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
    // The tenant is stored when a session starts, not before.
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('a passkey sign-in opens it too', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith() as never)
    const { c, onSignedIn } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPasskey(c)
    expect(c().step).toBe('change-password')
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('the picker\'s passkey (DEF-08) opens it', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith() as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [METHOD.passkey, METHOD.totp])
    await pick(c, 'passkey')
    expect(c().step).toBe('change-password')
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  // Every verify of a second factor can be the last factor: each opens the step instead of a session.
  it.each([
    ['an authenticator code', 'totp', verifyMFA, (c: () => SignInController) => verify(c, '123456')],
    ['an emailed code', 'email', verifyEmailOTP, (c: () => SignInController) => verify(c, '123456')],
    ['a texted code', 'sms', verifySMSOTP, (c: () => SignInController) => verify(c, '123456')],
    ['a push', 'push', verifyPushChallenge, (c: () => SignInController) => verify(c, '')],
  ] as const)('%s opens it', async (_name, method, verifier, submit) => {
    vi.mocked(verifier as typeof verifyMFA).mockResolvedValue(passwordChangeWith() as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [METHOD.totp, METHOD.email, METHOD.sms, METHOD.push])
    await pick(c, method)
    await submit(c)
    expect(c().step).toBe('change-password')
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('a recovery code opens it', async () => {
    vi.mocked(verifyRecoveryCode).mockResolvedValue(passwordChangeWith() as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [METHOD.totp])
    await pick(c, 'totp')
    await recover(c)
    expect(c().step).toBe('change-password')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('the flag wins over a user in the same answer: no sign-in without the change', async () => {
    vi.mocked(login).mockResolvedValueOnce({ ...passwordChangeWith(), user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPassword(c)
    expect(c().step).toBe('change-password')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('the second factor is dropped on the way: nothing can still be verified', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith() as never)
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'totp')
    await verify(c, '123456')
    expect(c().methods).toEqual([])
    expect(c().chosen).toBeNull()
    await verify(c, '654321')
    expect(verifyMFA).toHaveBeenCalledTimes(1)
  })
})

describe('useSignIn change: a broken answer is not a sign-in', () => {
  it('the flag with no token, from a password: the server alert, no step change', async () => {
    const { c, onSignedIn } = hook()
    await passwordThenChange(c, null)
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'server' })
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('an empty token is as missing as an absent one', async () => {
    const { c } = hook()
    await passwordThenChange(c, '')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'server' })
  })

  it('from a passkey', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith(null) as never)
    const { c, onSignedIn } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPasskey(c)
    expect(c().step).toBe('start')
    expect(c().alert).toEqual({ kind: 'server' })
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('from a second factor: the code step stays, and says so', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith(null) as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(c().step).toBe('mfa-verify')
    expect(c().alert).toEqual({ kind: 'server' })
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('from the picker\'s passkey', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith(null) as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [METHOD.passkey, METHOD.totp])
    await pick(c, 'passkey')
    expect(c().step).toBe('mfa-picker')
    expect(c().alert).toEqual({ kind: 'server' })
    expect(onSignedIn).not.toHaveBeenCalled()
  })
})

describe('useSignIn change: choosing the password', () => {
  it('sends the token and the new password once, then signs in as any sign-in does', async () => {
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    await passwordThenChange(c)
    expect(await change(c)).toBe('ok')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
    expect(changeRequiredPassword).toHaveBeenCalledWith(TOKEN, NEW_PASSWORD)
    expect(onSignedIn).toHaveBeenCalledTimes(1)
    expect(onSignedIn).toHaveBeenCalledWith(signedInUser, signedInUser.tenant_id)
    // The success chokepoint: the device's last tenant is the one that signed in.
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
    // The page is leaving: the guard stays held, so a second press makes no second session.
    expect(c().pending).toBe(true)
  })

  it('after a second factor: the same', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith() as never)
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    expect(await change(c)).toBe('ok')
    expect(changeRequiredPassword).toHaveBeenCalledWith('change-token', NEW_PASSWORD)
    expect(onSignedIn).toHaveBeenCalledWith(signedInUser, signedInUser.tenant_id)
  })

  it('a user the page refuses (no tenant) is not signed in, and the spent token is gone', async () => {
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: { ...signedInUser, tenant_id: '' } } as never)
    const { c, onSignedIn } = hook()
    await passwordThenChange(c)
    expect(await change(c)).toBe('error')
    expect(c().alert).toEqual({ kind: 'tenant_missing' })
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(c().pending).toBe(false)
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
  })

  it('sends nothing without a token, and says the sign-in has expired rather than nothing', async () => {
    const { c } = hook()
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).not.toHaveBeenCalled()
    expect(c().alert).toEqual({ kind: 'change_expired', reference: null })
  })

  it('a submit after the token is spent and its alert cleared says the sign-in has expired', async () => {
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: { ...signedInUser, tenant_id: '' } } as never)
    const { c } = hook()
    await passwordThenChange(c)
    await change(c)
    expect(c().alert).toEqual({ kind: 'tenant_missing' })
    // Typing in the field clears the alert; the step still shows its fields and its submit.
    act(() => c().clearAlert())
    expect(c().alert).toBeNull()
    expect(await change(c)).toBe('error')
    expect(c().alert).toEqual({ kind: 'change_expired', reference: null })
    expect(c().step).toBe('change-password')
    expect(c().pending).toBe(false)
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
  })

  it('sends the password as typed, not trimmed', async () => {
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook()
    await passwordThenChange(c)
    await change(c, ' spaced Pass1! ')
    expect(changeRequiredPassword).toHaveBeenCalledWith(TOKEN, ' spaced Pass1! ')
  })
})

describe('useSignIn change: what a refusal says', () => {
  it('a 400 on password is the policy alert, calls the refusal hook, and keeps the token and the step', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(400, authBody.passwordMix))
    const { c, onSignedIn } = hook()
    const refused = vi.fn()
    await passwordThenChange(c)
    expect(await change(c, 'weak', refused)).toBe('error')
    expect(c().alert).toEqual({ kind: 'password_policy', reference: null })
    expect(c().step).toBe('change-password')
    expect(refused).toHaveBeenCalledTimes(1)
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
    // The token survives a refused password (it is burned by the server after five): the next try is sent.
    await change(c, 'another-weak')
    expect(changeRequiredPassword).toHaveBeenLastCalledWith(TOKEN, 'another-weak')
  })

  it('the temporary password reused reads the same, on the same field', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(400, authBody.passwordSameAsTemporary))
    const { c } = hook()
    await passwordThenChange(c)
    await change(c)
    expect(c().alert).toEqual({ kind: 'password_policy', reference: null })
  })

  it('a 400 on another field is our request, not their password', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(400, authBody.invalidBody))
    const { c } = hook()
    const refused = vi.fn()
    await passwordThenChange(c)
    await change(c, NEW_PASSWORD, refused)
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
    expect(refused).not.toHaveBeenCalled()
  })

  it('a 401 is "sign in again": the token is gone, and a second submit sends nothing', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    const { c, onSignedIn } = hook()
    const refused = vi.fn()
    await passwordThenChange(c)
    expect(await change(c, NEW_PASSWORD, refused)).toBe('error')
    expect(c().alert).toEqual({ kind: 'change_expired', reference: null })
    expect(c().step).toBe('change-password')
    expect(refused).not.toHaveBeenCalled()
    expect(c().pending).toBe(false)

    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
    // The expiry stays said: nothing replaced it.
    expect(c().alert).toEqual({ kind: 'change_expired', reference: null })
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('a gateway\'s text 401 is an outage, not an expired sign-in: the token stays', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(401, authBody.gatewayBadSignature))
    const { c } = hook()
    await passwordThenChange(c)
    await change(c)
    expect(c().alert).toEqual({ kind: 'server', reference: null })
    vi.mocked(changeRequiredPassword).mockResolvedValueOnce({ user: signedInUser } as never)
    expect(await change(c)).toBe('ok')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(2)
  })

  it('a 429 starts the wait and keeps the token for after it', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    const { c } = hook({ now: () => T0 })
    await passwordThenChange(c)
    await change(c)
    expect(c().alert).toEqual({ kind: 'rate_limited', count: 30 })
    expect(c().blockedUntil).toBe(T0 + 30_000)
    // Nothing goes during the wait.
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
  })

  it('a network failure and a 500 keep the token for a retry', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosNetworkFailure)
    const { c } = hook()
    await passwordThenChange(c)
    await change(c)
    expect(c().alert).toEqual({ kind: 'network', reference: null })

    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(500, authBody.internal))
    await change(c)
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })

    vi.mocked(changeRequiredPassword).mockResolvedValueOnce({ user: signedInUser } as never)
    expect(await change(c)).toBe('ok')
    expect(changeRequiredPassword).toHaveBeenCalledTimes(3)
    expect(changeRequiredPassword).toHaveBeenLastCalledWith(TOKEN, NEW_PASSWORD)
  })

  it('the five-refusals burn: the fifth 400 is a 400, the next try a 401', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(400, authBody.passwordLength))
    const { c } = hook()
    await passwordThenChange(c)
    for (let i = 0; i < 5; i++) await change(c, `weak-${i}`)
    expect(c().alert?.kind).toBe('password_policy')
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await change(c)
    expect(c().alert?.kind).toBe('change_expired')
  })
})

describe('useSignIn change: where the token lives', () => {
  it('Back from a password sign-in lands on the password step and the token goes with the step', async () => {
    const { c } = hook()
    await passwordThenChange(c)
    act(() => c().back())
    expect(c().step).toBe('password')
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).not.toHaveBeenCalled()
  })

  it('Back after a second factor lands on the password step, never on a challenge that no longer exists', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith() as never)
    const { c } = hook()
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'totp')
    await verify(c, '123456')
    expect(c().step).toBe('change-password')
    act(() => c().back())
    expect(c().step).toBe('password')
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).not.toHaveBeenCalled()
  })

  it('Back after a passkey lands on the start step', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith() as never)
    const { c } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPasskey(c)
    act(() => c().back())
    expect(c().step).toBe('start')
  })

  it('"Sign in again" (back to the password step) from the change step discards the token', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith() as never)
    const { c } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPasskey(c)
    act(() => c().returnTo('password'))
    expect(c().step).toBe('password')
    expect(await change(c)).toBe('error')
    expect(changeRequiredPassword).not.toHaveBeenCalled()
    // The change step is not a place to come back to: Back from here is what led to it.
    act(() => c().back())
    expect(c().step).not.toBe('change-password')
  })

  it('a new sign-in after Back opens the step on its own, new token', async () => {
    const { c } = hook()
    await passwordThenChange(c, 'first-token')
    act(() => c().back())
    await passwordThenChange(c, 'second-token')
    expect(c().step).toBe('change-password')
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: signedInUser } as never)
    await change(c)
    expect(changeRequiredPassword).toHaveBeenCalledWith('second-token', NEW_PASSWORD)
  })

  it('an MFA user who leaves before choosing has nothing issued, and must repeat the second factor', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith() as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [])
    await verify(c, '123456')
    act(() => c().back())
    expect(onSignedIn).not.toHaveBeenCalled()
    // The next password sign-in is a new challenge.
    vi.mocked(login).mockResolvedValueOnce({ mfa_required: true, mfa_session_token: 'tok-2' } as never)
    await asPassword(c)
    expect(c().step).toBe('mfa-verify')
    expect(c().chosen?.method).toBe('totp')
  })

  it('a late answer for a challenge that was left opens nothing', async () => {
    let resolve!: (v: unknown) => void
    vi.mocked(verifyMFA).mockReturnValue(new Promise((r) => { resolve = r }) as never)
    const { c, onSignedIn } = hook()
    await challenged(c, [])
    let pending!: Promise<void>
    act(() => { pending = c().verifyCode('123456') })
    act(() => c().back())
    await act(async () => { resolve(passwordChangeWith()); await pending })
    expect(c().step).toBe('password')
    expect(c().pending).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('is in no URL and no storage, and in no console line', async () => {
    const lines = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m))
    try {
      vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(400, authBody.passwordLength))
      const { c } = hook()
      await passwordThenChange(c)
      await change(c, 'weak')
      expect(c().step).toBe('change-password')

      expect(window.location.href).not.toContain(TOKEN)
      expect(window.location.href).not.toContain('token')
      for (const store of [localStorage, sessionStorage]) {
        expect(JSON.stringify(Object.fromEntries(Object.entries(store)))).not.toContain(TOKEN)
      }
      for (const line of lines) expect(JSON.stringify(line.mock.calls)).not.toContain(TOKEN)
    } finally {
      for (const line of lines) line.mockRestore()
    }
  })
})
