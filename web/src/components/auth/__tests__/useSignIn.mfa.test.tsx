// The second factor of the sign-in machine (useMfaChallenge through useSignIn), on the auth service's
// real responses: which step a challenge opens, what each pick and code sends, and the session's two
// limits (5 minutes, 3 tries). Refusals the server can't tell apart on the wire are in
// useSignIn.mfa-refusals.test.tsx; what the steps draw is in routes/__tests__/-login.mfa*.test.tsx.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

import { login, verifyMFA, verifyRecoveryCode } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP, verifyEmailOTP,
} from '@/api/mfa'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { authBody, axiosFailure, signedInUser } from '@/test/authFixtures'
import { MFA_ATTEMPTS_MAX, MFA_SESSION_TTL_MS } from '../useMfaChallenge'
import type { SignInController } from '../useSignIn'
import { METHOD, T0, challenged, hook } from './signInHarness'

let clock = T0
const now = () => clock
const verify = (c: () => SignInController, code: string) => act(async () => { await c().verifyCode(code) })
const pick = (c: () => SignInController, m: keyof typeof METHOD) => act(async () => { await c().pickMethod(METHOD[m]) })
const wrongCode = () => axiosFailure(401, authBody.unauthorized)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  // The session is alive unless a test says otherwise (POST /auth/mfa/methods, 200).
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([METHOD.totp])
  localStorage.clear()
  clock = T0
})

describe('useSignIn MFA: the server\'s limits', () => {
  it('mirrors MFASessionTTL and MFAAttemptsMax as services/auth declares them', () => {
    // Read from the Go source, as test/devProxyCoverage.test.ts reads the gateway's routes: a change
    // on either side fails here, not in a sign-in.
    const go = readFileSync(resolve(__dirname, '../../../../../services/auth/internal/service/service.go'), 'utf8')
    const ttl = /\bMFASessionTTL\s*=\s*(\d+)\s*\*\s*time\.Minute\b/.exec(go)
    const max = /\bMFAAttemptsMax\s*=\s*(\d+)\b/.exec(go)
    expect(ttl, 'MFASessionTTL in minutes').not.toBeNull()
    expect(max, 'MFAAttemptsMax').not.toBeNull()
    expect(MFA_SESSION_TTL_MS).toBe(Number(ttl?.[1]) * 60_000)
    expect(MFA_ATTEMPTS_MAX).toBe(Number(max?.[1]))
  })
})

describe('useSignIn MFA: the step a challenge opens', () => {
  it('an empty list (absent on the wire) is the authenticator app, straight to the code', async () => {
    const { c, onSignedIn } = hook({ now })
    await challenged(c, [])
    expect(c().step).toBe('mfa-verify')
    expect(c().chosen?.method).toBe('totp')
    expect(c().methods).toEqual([])
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('a list opens the picker in the server\'s order, with nothing chosen yet', async () => {
    const { c } = hook({ now })
    await challenged(c, [METHOD.totp, METHOD.email, METHOD.sms])
    expect(c().step).toBe('mfa-picker')
    expect(c().methods).toEqual([METHOD.totp, METHOD.email, METHOD.sms])
    expect(c().chosen).toBeNull()
  })

  it('leaves out a passkey this browser cannot use, but not the only method there is', async () => {
    const one = hook({ now })
    await challenged(one.c, [METHOD.passkey, METHOD.totp])
    expect(one.c().methods).toEqual([METHOD.totp])
    const only = hook({ now })
    await challenged(only.c, [METHOD.passkey])
    expect(only.c().methods).toEqual([METHOD.passkey])
  })
})

describe('useSignIn MFA: picking a method', () => {
  it('a passkey signs in with the tenant and email of the password, and starts nothing (DEF-08)', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook({ now })
    await challenged(c, [METHOD.passkey, METHOD.totp])
    await pick(c, 'passkey')
    expect(loginWithPasskey).toHaveBeenCalledWith({ tenant_slug: 'globex', email: 'alice@example.com' })
    expect(startEmailOTP).not.toHaveBeenCalled()
    expect(startSMSOTP).not.toHaveBeenCalled()
    expect(startPushChallenge).not.toHaveBeenCalled()
    expect(onSignedIn).toHaveBeenCalledWith(signedInUser, signedInUser.tenant_id)
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
  })

  it('email starts with the session token, then asks for the code', async () => {
    vi.mocked(startEmailOTP).mockResolvedValue(undefined)
    const { c } = hook({ now })
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'email')
    expect(startEmailOTP).toHaveBeenCalledWith('tok')
    expect(c().step).toBe('mfa-verify')
    expect(c().chosen).toEqual(METHOD.email)
    expect(c().focusTarget).toBeNull()
  })

  it('the authenticator app sends nothing until there is a code', async () => {
    const { c } = hook({ now })
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'totp')
    expect(c().step).toBe('mfa-verify')
    expect(verifyMFA).not.toHaveBeenCalled()
  })

  it('a 409 on a start stays on the picker, says so, and drops that method', async () => {
    vi.mocked(startSMSOTP).mockRejectedValue(axiosFailure(409, authBody.methodUnavailable))
    const { c } = hook({ now })
    await challenged(c, [METHOD.totp, METHOD.sms])
    await pick(c, 'sms')
    expect(c().step).toBe('mfa-picker')
    expect(c().alert).toEqual({ kind: 'method_unavailable', reference: null })
    expect(c().methods).toEqual([METHOD.totp])
  })
})

describe('useSignIn MFA: codes', () => {
  it('sends the code without its spaces', async () => {
    vi.mocked(verifyMFA).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook({ now })
    await challenged(c, [])
    await verify(c, '123 456')
    expect(verifyMFA).toHaveBeenCalledWith('tok', '123456')
    expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  it('sends an emailed code to the email route', async () => {
    vi.mocked(startEmailOTP).mockResolvedValue(undefined)
    vi.mocked(verifyEmailOTP).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook({ now })
    await challenged(c, [METHOD.email])
    await pick(c, 'email')
    await verify(c, '٦٥٤٣٢١')
    expect(verifyEmailOTP).toHaveBeenCalledWith('tok', '654321')
    expect(verifyMFA).not.toHaveBeenCalled()
  })

  it('a recovery code goes upper-cased without its separators, and signs in (DEF-05)', async () => {
    vi.mocked(verifyRecoveryCode).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook({ now })
    await challenged(c, [])
    act(() => c().goTo('mfa-recovery', 'mfa-use-recovery'))
    await act(async () => { await c().verifyRecovery(' abcd-efgh ') })
    expect(verifyRecoveryCode).toHaveBeenCalledWith('tok', 'ABCDEFGH')
    expect(onSignedIn).toHaveBeenCalledWith(signedInUser, signedInUser.tenant_id)
  })

  it('sends nothing for an empty code', async () => {
    const { c } = hook({ now })
    await challenged(c, [])
    await verify(c, '  ')
    await act(async () => { await c().verifyRecovery(' - ') })
    expect(verifyMFA).not.toHaveBeenCalled()
    expect(verifyRecoveryCode).not.toHaveBeenCalled()
  })
})

describe('useSignIn MFA: the 3 tries', () => {
  it('the third refused code returns to the first step, and a fourth sends nothing', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(wrongCode())
    const { c } = hook({ now })
    await challenged(c, [])
    await verify(c, '111111')
    expect(c().alert).toEqual({ kind: 'totp_refused', reference: null })
    await verify(c, '222222')
    expect(c().step).toBe('mfa-verify')
    await verify(c, '333333')
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'mfa_expired', reference: null })
    await verify(c, '444444')
    expect(verifyMFA).toHaveBeenCalledTimes(3)
    // The session is asked about after the first two only: the third ends it either way.
    expect(listEnrolledMethodsByMFASession).toHaveBeenCalledTimes(2)
  })

  it('one count across methods and recovery codes; picking again does not reset it', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(wrongCode())
    vi.mocked(verifyEmailOTP).mockRejectedValue(wrongCode())
    vi.mocked(verifyRecoveryCode).mockRejectedValue(wrongCode())
    vi.mocked(startEmailOTP).mockResolvedValue(undefined)
    const { c } = hook({ now })
    await challenged(c, [METHOD.totp, METHOD.email])
    await pick(c, 'totp')
    await verify(c, '111111')
    act(() => c().returnTo('mfa-picker'))
    await pick(c, 'email')
    await verify(c, '222222')
    act(() => c().goTo('mfa-recovery', 'mfa-use-recovery'))
    await act(async () => { await c().verifyRecovery('ABCDEFGH') })
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('mfa_expired')
  })

  it('a new password sign-in starts a new challenge at no tries', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(wrongCode())
    const { c } = hook({ now })
    await challenged(c, [])
    await verify(c, '111111')
    await verify(c, '222222')
    clock += MFA_SESSION_TTL_MS
    await verify(c, '333333')
    expect(c().alert?.kind).toBe('mfa_expired')
    expect(verifyMFA).toHaveBeenCalledTimes(2)

    await challenged(c, [])
    await verify(c, '444444')
    await verify(c, '555555')
    expect(c().step).toBe('mfa-verify')
    await verify(c, '666666')
    expect(c().step).toBe('password')
    expect(verifyMFA).toHaveBeenCalledTimes(5)
  })
})

describe('useSignIn MFA: the 5 minutes', () => {
  it('sends nothing once they have passed, drops the challenge and says why', async () => {
    const { c } = hook({ now })
    await challenged(c, [])
    clock += MFA_SESSION_TTL_MS
    await verify(c, '123456')
    expect(verifyMFA).not.toHaveBeenCalled()
    expect(c().step).toBe('password')
    expect(c().alert).toEqual({ kind: 'mfa_expired', reference: null })
    expect(c().chosen).toBeNull()
  })

  it('still sends a millisecond before', async () => {
    vi.mocked(verifyMFA).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook({ now })
    await challenged(c, [])
    clock += MFA_SESSION_TTL_MS - 1
    await verify(c, '123456')
    expect(verifyMFA).toHaveBeenCalledTimes(1)
  })

  it('applies to a start and a recovery code too', async () => {
    const { c } = hook({ now })
    await challenged(c, [METHOD.email, METHOD.sms])
    clock += MFA_SESSION_TTL_MS
    await pick(c, 'email')
    expect(startEmailOTP).not.toHaveBeenCalled()
    expect(c().alert?.kind).toBe('mfa_expired')

    clock = T0
    await challenged(c, [])
    act(() => c().goTo('mfa-recovery', 'mfa-use-recovery'))
    clock += MFA_SESSION_TTL_MS
    await act(async () => { await c().verifyRecovery('ABCDEFGH') })
    expect(verifyRecoveryCode).not.toHaveBeenCalled()
    expect(c().step).toBe('password')
  })

  it('counts from the password\'s answer, not from the page\'s load', async () => {
    vi.mocked(verifyMFA).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook({ now })
    clock += MFA_SESSION_TTL_MS * 2
    await challenged(c, [])
    await verify(c, '123456')
    expect(verifyMFA).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledTimes(1)
  })
})
