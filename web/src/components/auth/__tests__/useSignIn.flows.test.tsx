// The sign-in step machine: rate limits, passkeys, moving between steps and single sign-on. The first
// step and password sign-in are in useSignIn.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/api/auth', () => ({ login: vi.fn() }))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import { login } from '@/api/auth'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { CORRELATION_ID, authBody, axiosFailure, mfaChallenge, signedInUser } from '@/test/authFixtures'
import { restoreLocation, stubLocation } from '@/test/location'
import { T0, asPasskey, asPassword, hook } from './signInHarness'

let assign: ReturnType<typeof stubLocation>

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  localStorage.clear()
  assign = stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.useRealTimers()
})

describe('useSignIn: rate limits', () => {
  it('a 429 with Retry-After blocks for those seconds and says so', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    const { c } = hook()
    await asPassword(c)
    expect(c().alert).toEqual({ kind: 'rate_limited', count: 30 })
    expect(c().blockedUntil).toBe(T0 + 30_000)
    expect(c().pending).toBe(false) // BUG-D: the spinner is never stuck after a 429
  })

  it('a 429 without one blocks for a minute', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.ipLimited))
    const { c } = hook()
    await asPassword(c)
    expect(c().alert?.count).toBe(60)
    expect(c().blockedUntil).toBe(T0 + 60_000)
  })

  it('sends nothing while blocked, keeps the reason on an edit, and lifts at the deadline', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    const { c } = hook({ now: Date.now })
    await asPassword(c)

    await asPassword(c)
    expect(login).toHaveBeenCalledTimes(1)

    act(() => c().setEmail('alice@example.com'))
    expect(c().alert?.kind).toBe('rate_limited')

    act(() => { vi.advanceTimersByTime(29_999) })
    expect(c().blockedUntil).toBe(T0 + 30_000)
    act(() => { vi.advanceTimersByTime(1) })
    expect(c().blockedUntil).toBeNull()
    expect(c().alert).toBeNull()
  })

  it('a locked account is not a countdown', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.locked))
    const { c } = hook()
    await asPassword(c)
    expect(c().alert?.kind).toBe('locked')
    expect(c().blockedUntil).toBeNull()
  })
})

describe('useSignIn: passkey', () => {
  beforeEach(() => vi.mocked(isWebAuthnSupported).mockReturnValue(true))

  it('holds the guard after a success, so a second press runs no second ceremony', async () => {
    vi.mocked(loginWithPasskey).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook()
    await asPasskey(c)
    await asPasskey(c)
    expect(loginWithPasskey).toHaveBeenCalledTimes(1)
    expect(c().pending).toBe(true)
  })

  it('signs in through the same chokepoint', async () => {
    vi.mocked(loginWithPasskey).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    act(() => c().setEmail('alice@example.com'))
    await asPasskey(c)
    expect(loginWithPasskey).toHaveBeenCalledWith({ tenant_slug: 'globex', email: 'alice@example.com' })
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
    expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  it('a 501 turns passkeys off for the visit and moves to the password step', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(501, authBody.passkeyNotConfigured))
    const { c } = hook()
    await asPasskey(c)
    expect(c().passkeysUsable).toBe(false)
    expect(c().firstStep).toBe('password')
    expect(c().step).toBe('password')
    expect(c().alert?.kind).toBe('passkey_off')
  })

  it('a 501 stays on the start step for an SSO link, which still has SSO to offer', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(501, authBody.passkeyNotConfigured))
    const { c } = hook({ search: { tenant: 'globex', sso: 'saml' } })
    await asPasskey(c)
    expect(c().passkeysUsable).toBe(false)
    expect(c().step).toBe('start')
  })

  it('says the same thing for an unknown account and for one with no passkey', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    const unknown = hook()
    await asPasskey(unknown.c)
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(404, authBody.passkeyNone))
    const none = hook()
    await asPasskey(none.c)
    expect(unknown.c().alert).toEqual({ kind: 'passkey_none', reference: null })
    expect(none.c().alert).toEqual(unknown.c().alert)
  })

  it('a refused prompt is a cancel, and stays on the step', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'))
    const { c } = hook()
    await asPasskey(c)
    expect(c().alert?.kind).toBe('passkey_cancelled')
    expect(c().step).toBe('start')
    expect(c().passkeysUsable).toBe(true)
  })

  it('a failed assertion is the server\'s 500, with its reference', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(500, authBody.internal))
    const { c } = hook()
    await asPasskey(c)
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
  })

  it('stops at a suspended account', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(403, authBody.accountNotActive))
    const { c, onSignedIn } = hook()
    await asPasskey(c)
    expect(c().alert?.kind).toBe('account_not_active')
    expect(onSignedIn).not.toHaveBeenCalled()
  })
})

describe('useSignIn: moving between steps', () => {
  beforeEach(() => vi.mocked(isWebAuthnSupported).mockReturnValue(true))

  it('goes back to the previous step and names the control that opened this one', () => {
    const { c } = hook()
    act(() => c().goTo('password', 'login-with-password'))
    expect(c().step).toBe('password')
    expect(c().focusTarget).toBeNull()
    act(() => c().back())
    expect(c().step).toBe('start')
    expect(c().focusTarget).toBe('login-with-password')
  })

  it('returns to the step a link names, not to wherever the history goes (with the sent step on)', () => {
    const { c } = hook()
    act(() => c().goTo('password', 'login-with-password'))
    act(() => c().goTo('sent', 'login-magic-link'))
    act(() => c().goTo('password'))
    act(() => c().returnTo('start'))
    expect(c().step).toBe('start')
    expect(c().focusTarget).toBe('login-with-password')
    act(() => c().back())
    expect(c().step).toBe('start') // nothing before it: the first step
  })

  it('opens a named step fresh when the history never passed it', () => {
    const { c } = hook({ search: { tenant: 'globex', sso: 'oidc' } })
    act(() => c().returnTo('password'))
    expect(c().step).toBe('password')
    expect(c().focusTarget).toBeNull()
  })

  it('leaves an alert behind when the step changes', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'))
    const { c } = hook()
    await asPasskey(c)
    act(() => c().goTo('password', 'login-with-password'))
    expect(c().alert).toBeNull()
  })

  it('clears on an edit', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'))
    const { c } = hook()
    await asPasskey(c)
    act(() => c().setEmail('a'))
    expect(c().alert).toBeNull()
    await asPasskey(c)
    act(() => c().setTenant('b'))
    expect(c().alert).toBeNull()
    await asPasskey(c)
    act(() => c().clearAlert())
    expect(c().alert).toBeNull()
  })

  it('back from the second factor drops the challenge', async () => {
    vi.mocked(login).mockResolvedValue(mfaChallenge as never)
    const { c } = hook()
    act(() => c().goTo('password', 'login-with-password'))
    await asPassword(c)
    expect(c().step).toBe('mfa-picker')
    expect(c().methods).toEqual(mfaChallenge.mfa_methods)
    act(() => c().back())
    expect(c().step).toBe('password')
    expect(c().methods).toEqual([])
    expect(c().chosen).toBeNull()
  })
})

describe('useSignIn: single sign-on', () => {
  it('goes to the service only when told to', () => {
    const { c } = hook({ search: { tenant: 'globex', sso: 'oidc' } })
    expect(assign).not.toHaveBeenCalled()
    act(() => c().continueWithSso())
    expect(assign).toHaveBeenCalledWith('/api/v1/auth/oidc/globex/login')
  })

  it('refuses a slug the field was edited into (PF-16)', () => {
    const { c } = hook({ search: { tenant: 'globex', sso: 'saml' } })
    act(() => c().setTenant('../../evil'))
    act(() => c().continueWithSso())
    expect(assign).not.toHaveBeenCalled()
  })

  it('does nothing without a link naming the protocol', () => {
    const { c } = hook()
    act(() => c().continueWithSso())
    expect(assign).not.toHaveBeenCalled()
  })
})
