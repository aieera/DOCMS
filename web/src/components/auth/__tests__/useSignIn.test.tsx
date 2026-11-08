// The sign-in step machine, on the auth service's real responses (src/test/authFixtures.ts): the first
// step and a password sign-in. Rate limits, passkeys, moving between steps and SSO are in
// useSignIn.flows.test.tsx; what the steps draw is in routes/__tests__/-login.*.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('@/api/auth', () => ({ login: vi.fn() }))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import { login } from '@/api/auth'
import { isWebAuthnSupported } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { CORRELATION_ID, authBody, axiosFailure, axiosNetworkFailure, mfaChallenge, signedInUser } from '@/test/authFixtures'
import { asPassword, hook } from './signInHarness'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  localStorage.clear()
})
afterEach(() => vi.unstubAllGlobals())

describe('useSignIn: the first step', () => {
  it('starts on the password step when the browser has no WebAuthn', () => {
    const { c } = hook()
    expect(c().passkeysUsable).toBe(false)
    expect(c().firstStep).toBe('password')
    expect(c().step).toBe('password')
  })

  it('starts on the start step when it has', () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    const { c } = hook()
    expect(c().passkeysUsable).toBe(true)
    expect(c().firstStep).toBe('start')
    expect(c().step).toBe('start')
  })

  it('treats an insecure origin as no passkeys, whatever the browser exposes', () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.stubGlobal('isSecureContext', false)
    const { c } = hook()
    expect(c().passkeysUsable).toBe(false)
    expect(c().step).toBe('password')
  })

  it('shows the start step for an SSO link even without passkeys', () => {
    const { c } = hook({ search: { tenant: 'globex', sso: 'oidc' } })
    expect(c().sso).toBe('oidc')
    expect(c().firstStep).toBe('start')
  })

  it('offers no SSO for { sso } without a tenant', () => {
    const { c } = hook({ search: { sso: 'oidc' } })
    expect(c().sso).toBeNull()
    expect(c().firstStep).toBe('password')
  })

  it('starts from the resolved tenant and says where it came from', () => {
    const { c } = hook()
    expect(c().tenant).toBe('globex')
    expect(c().tenantSource).toBe('query')
  })

  it('treats a typed tenant as nobody\'s resolved value', () => {
    const { c } = hook()
    act(() => c().setTenant('initech'))
    expect(c().tenant).toBe('initech')
    expect(c().tenantSource).toBe('none')
  })
})

describe('useSignIn: password', () => {
  it('a 401 is an `invalid` alert, and no tenant is stored', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    vi.mocked(login).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    const { c, onSignedIn } = hook()
    act(() => c().setEmail('alice@example.com'))

    let outcome: string | undefined
    await act(async () => { outcome = await c().signInWithPassword('wrong') })

    expect(outcome).toBe('error')
    expect(c().alert).toEqual({ kind: 'invalid', reference: null })
    expect(setItem).not.toHaveBeenCalledWith(LAST_TENANT_KEY, expect.anything())
    expect(onSignedIn).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('sends what the server would trim, trimmed', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    const { c } = hook({ search: {} })
    act(() => c().setTenant(' globex '))
    act(() => c().setEmail(' alice@example.com '))
    await asPassword(c)
    expect(login).toHaveBeenCalledWith('alice@example.com', 'correct-horse', 'globex')
  })

  it('on success stores the tenant first, then calls onSignedIn once with the user and tenant id', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    let storedWhenCalled: string | null = null
    onSignedIn.mockImplementation(() => { storedWhenCalled = localStorage.getItem(LAST_TENANT_KEY) })

    let outcome: string | undefined
    await act(async () => { outcome = await c().signInWithPassword('correct-horse') })

    expect(outcome).toBe('ok')
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
    expect(storedWhenCalled).toBe('globex')
    expect(onSignedIn).toHaveBeenCalledTimes(1)
    expect(onSignedIn).toHaveBeenCalledWith(signedInUser, signedInUser.tenant_id)
  })

  it('does not report a fault in the page\'s own code after a success as a failed sign-in', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    onSignedIn.mockImplementation(() => { throw new Error('navigation broke') })
    await expect(act(async () => { await c().signInWithPassword('correct-horse') })).rejects.toThrow('navigation broke')
    expect(c().alert).toBeNull()
    expect(c().pending).toBe(false)
  })

  it('a user without a tenant id is `tenant_missing`: no session, nothing stored', async () => {
    vi.mocked(login).mockResolvedValue({ user: { ...signedInUser, tenant_id: '' } } as never)
    const { c, onSignedIn } = hook()
    let outcome: string | undefined
    await act(async () => { outcome = await c().signInWithPassword('correct-horse') })
    expect(outcome).toBe('error')
    expect(c().alert?.kind).toBe('tenant_missing')
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('a challenge moves to the picker and signs nobody in', async () => {
    vi.mocked(login).mockResolvedValue(mfaChallenge as never)
    const { c, onSignedIn } = hook()
    let outcome: string | undefined
    await act(async () => { outcome = await c().signInWithPassword('correct-horse') })
    expect(outcome).toBe('mfa')
    expect(c().step).toBe('mfa-picker')
    expect(onSignedIn).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('a challenge with no token cannot produce a session', async () => {
    vi.mocked(login).mockResolvedValue({ mfa_required: true, user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    let outcome: string | undefined
    await act(async () => { outcome = await c().signInWithPassword('correct-horse') })
    expect(outcome).toBe('error')
    expect(c().alert?.kind).toBe('server')
    expect(onSignedIn).not.toHaveBeenCalled()
  })

  it('a second press while one is in flight sends nothing', async () => {
    let fail: (e: unknown) => void = () => {}
    vi.mocked(login).mockReturnValue(new Promise((_, r) => { fail = r }))
    const { c } = hook()
    let first: Promise<string> = Promise.resolve('')
    act(() => { first = c().signInWithPassword('correct-horse') })
    expect(c().pending).toBe(true)
    await act(async () => { await c().signInWithPassword('correct-horse') })
    expect(login).toHaveBeenCalledTimes(1)
    await act(async () => { fail(axiosFailure(401, authBody.unauthorized)); await first })
    expect(c().pending).toBe(false) // a failure frees the button for the next try
  })

  it('holds the guard after a success: a press while the page navigates makes no second session', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    const { c, onSignedIn } = hook()
    await asPassword(c)
    expect(c().pending).toBe(true)
    await asPassword(c)
    expect(login).toHaveBeenCalledTimes(1)
    expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  it('frees the guard when a success is refused (no tenant id) or needs a second step', async () => {
    vi.mocked(login).mockResolvedValueOnce({ user: { ...signedInUser, tenant_id: '' } } as never)
    const { c } = hook()
    await asPassword(c)
    expect(c().pending).toBe(false)
    vi.mocked(login).mockResolvedValueOnce(mfaChallenge as never)
    await asPassword(c)
    expect(login).toHaveBeenCalledTimes(2)
    expect(c().pending).toBe(false)
  })

  it('drops the previous alert when a new attempt starts, so a repeat is announced again', async () => {
    let release: (v: never) => void = () => {}
    vi.mocked(login).mockRejectedValueOnce(axiosFailure(401, authBody.unauthorized))
    const { c } = hook()
    await asPassword(c)
    expect(c().alert?.kind).toBe('invalid')
    vi.mocked(login).mockReturnValue(new Promise((r) => { release = r }))
    let second: Promise<string> = Promise.resolve('')
    act(() => { second = c().signInWithPassword('correct-horse') })
    expect(c().alert).toBeNull()
    await act(async () => { release({ user: signedInUser } as never); await second })
  })

  it('carries the correlation id of a 500, and none on anything else', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(500, authBody.internal))
    const { c } = hook()
    await asPassword(c)
    expect(c().alert).toEqual({ kind: 'server', reference: CORRELATION_ID })
  })

  it('reads a network failure as one', async () => {
    vi.mocked(login).mockRejectedValue(axiosNetworkFailure)
    const { c } = hook()
    await asPassword(c)
    expect(c().alert?.kind).toBe('network')
  })
})

