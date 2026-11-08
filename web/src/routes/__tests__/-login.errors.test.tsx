// What a failed sign-in does to the page: one inline message, never a toast, and focus somewhere
// that makes sense. On the service's real responses (src/test/authFixtures.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: '/login', ...opts } as never),
  }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  login: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => true), loginWithPasskey: vi.fn() }))

import { toast } from 'sonner'
import { login } from '@/api/auth'
import { loginWithPasskey } from '@/api/webauthn'
import { useAuthStore } from '@/store/authStore'
import { CORRELATION_ID, authBody, axiosFailure, axiosNetworkFailure, signedInUser } from '@/test/authFixtures'
import {
  card, emailField, passkeyButton, passwordField, renderLogin, signInButton, withPassword,
} from './-loginPage'
import { restoreLocation, stubLocation } from '@/test/location'

let assign: ReturnType<typeof stubLocation>

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false } as never)
  assign = stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

async function atPasswordStep(path = '/login?tenant=globex') {
  const router = await renderLogin(path)
  fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
  fireEvent.click(withPassword())
  fireEvent.change(passwordField(), { target: { value: 'correct-horse' } })
  return router
}

async function atStartStep() {
  await renderLogin('/login?tenant=globex')
  fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
}

describe('sign-in failures: password', () => {
  it('a 401 is an inline alert, empties and focuses the password, and never toasts', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await atPasswordStep()
    fireEvent.click(signInButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your tenant, email and password, and try again.')
    expect(passwordField()).toHaveValue('')
    expect(passwordField()).toHaveFocus()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('empties a refused password before the next submit can send it, however fast it comes (A M-1)', async () => {
    let form: HTMLFormElement | null = null
    vi.mocked(login).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    vi.mocked(login).mockImplementationOnce(() => {
      const refusal = Promise.reject(axiosFailure(401, authBody.unauthorized))
      // A second Enter in the same turn as the answer, before the page redraws.
      refusal.catch(() => queueMicrotask(() => form?.requestSubmit()))
      return refusal
    })
    await atPasswordStep()
    form = passwordField().closest('form')
    fireEvent.click(signInButton())
    await screen.findByRole('alert')
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('clears the alert on an edit, of the password too', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await atPasswordStep()
    fireEvent.click(signInButton())
    await screen.findByRole('alert')
    fireEvent.change(passwordField(), { target: { value: 'x' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a 500 shows the reference and keeps the password', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(500, authBody.internal))
    await atPasswordStep()
    fireEvent.click(signInButton())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("SeDoc couldn't sign you in right now. Try again in a moment.")
    expect(alert.querySelector('bdi[dir="ltr"]')).toHaveTextContent(CORRELATION_ID)
    expect(passwordField()).toHaveValue('correct-horse')
  })

  it('keeps focus on the button while the request runs and when it fails', async () => {
    vi.mocked(login).mockRejectedValue(axiosNetworkFailure)
    await atPasswordStep()
    act(() => signInButton().focus())
    fireEvent.click(signInButton())
    expect(signInButton()).not.toBeDisabled()
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach SeDoc.")
    expect(signInButton()).toHaveFocus()
    expect(signInButton()).not.toHaveAttribute('aria-disabled')
  })

  it('a 429 says how long, and takes "Sign in" away until then', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    await atPasswordStep()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    // One render of the page after the clock is faked, so its handlers read the faked clock too.
    fireEvent.change(emailField(), { target: { value: 'alice@example.org' } })
    act(() => signInButton().focus())
    fireEvent.click(signInButton())
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    expect(screen.getByRole('alert')).toHaveTextContent('Too many sign-in attempts from this network. Try again in 30 seconds.')
    expect(signInButton()).toBeDisabled()
    expect(passwordField()).toHaveFocus() // the button that went away had it

    await act(async () => { await vi.advanceTimersByTimeAsync(29_999) })
    expect(signInButton()).toBeDisabled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(signInButton()).not.toBeDisabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a locked account does not take the button away', async () => {
    vi.mocked(login).mockRejectedValue(axiosFailure(429, authBody.locked))
    await atPasswordStep()
    fireEvent.click(signInButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('This account is locked for up to 15 minutes')
    expect(signInButton()).not.toBeDisabled()
  })

  it('a user without a tenant id gets the alert and no session', async () => {
    vi.mocked(login).mockResolvedValue({ user: { ...signedInUser, tenant_id: '' } } as never)
    await atPasswordStep()
    fireEvent.click(signInButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('no tenant was assigned')
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })
})

describe('sign-in failures: passkey', () => {
  it('reads the same for an unknown account and for a known one with no passkey (PF-12)', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await atStartStep()
    fireEvent.click(passkeyButton())
    const unknown = (await screen.findByRole('alert')).outerHTML

    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(404, authBody.passkeyNone))
    fireEvent.click(passkeyButton())
    await waitFor(() => expect(loginWithPasskey).toHaveBeenCalledTimes(2))
    expect((await screen.findByRole('alert')).outerHTML).toBe(unknown)
    expect(unknown).toContain("We couldn't find a passkey for this tenant and email.")
    expect(unknown).not.toContain(CORRELATION_ID)
  })

  it('a cancelled prompt is a muted status, not an alert', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'))
    await atStartStep()
    fireEvent.click(passkeyButton())
    expect(await screen.findByRole('status')).toHaveTextContent('Passkey sign-in was cancelled.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a 501 moves to the password step with the reason and focuses a field', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(501, authBody.passkeyNotConfigured))
    await atStartStep()
    fireEvent.click(passkeyButton())
    expect(await screen.findByRole('alert')).toHaveTextContent("Passkeys aren't turned on for this SeDoc. Sign in with your password.")
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(passwordField()).toHaveFocus()
    expect(screen.queryByTestId('login-use-passkey')).not.toBeInTheDocument()
  })

  it('a 501 on an SSO link stays on the start step and hands focus to the next action', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(501, authBody.passkeyNotConfigured))
    await renderLogin('/login?tenant=globex&sso=saml')
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    act(() => passkeyButton().focus())
    fireEvent.click(passkeyButton())
    await screen.findByRole('alert')
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(screen.queryByTestId('login-passkey')).not.toBeInTheDocument()
    expect(withPassword()).toHaveFocus()
  })

  it('a 429 on the start step hands focus on from the button it took away', async () => {
    vi.mocked(loginWithPasskey).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '5' }))
    await atStartStep()
    act(() => passkeyButton().focus())
    fireEvent.click(passkeyButton())
    await screen.findByRole('alert')
    expect(passkeyButton()).toBeDisabled()
    expect(emailField()).toHaveFocus()
  })
})

describe('sign-in success', () => {
  it('fills the store and honours ?redirect=', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    await atPasswordStep('/login?tenant=globex&redirect=/protected/c-1')
    fireEvent.click(signInButton())
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/protected/c-1'))
    expect(useAuthStore.getState().tenantId).toBe(signedInUser.tenant_id)
  })

  it('keeps the button held while the page leaves: a second Enter sends nothing', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    await atPasswordStep('/login?tenant=globex&redirect=/protected/c-1')
    fireEvent.click(signInButton())
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
    expect(signInButton()).toHaveAttribute('aria-busy', 'true')
    fireEvent.submit(screen.getByRole('form'))
    await act(async () => {})
    expect(login).toHaveBeenCalledTimes(1)
    expect(assign).toHaveBeenCalledTimes(1)
  })

  it('goes home without one', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    await atPasswordStep()
    fireEvent.click(signInButton())
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })

  it('never follows an off-site ?redirect=', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    await atPasswordStep('/login?tenant=globex&redirect=https://evil.example')
    fireEvent.click(signInButton())
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })

  it('takes the passkey path to the same place', async () => {
    vi.mocked(loginWithPasskey).mockResolvedValue({ user: signedInUser } as never)
    await atStartStep()
    fireEvent.click(passkeyButton())
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
  })
})
