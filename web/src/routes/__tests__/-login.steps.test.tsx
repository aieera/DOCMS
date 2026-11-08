// The sign-in steps, on a real router: what each step shows, in what order, and where focus lands.
// Failures are in -login.errors.test.tsx; axe, literals and the hidden sent step in -login.a11y.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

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

const gates = vi.hoisted(() => ({ on: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => gates.on || actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode }) => (can(p.cap) ? p.children : null),
  }
})

import { login } from '@/api/auth'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { signedInUser } from '@/test/authFixtures'
import {
  card, emailField, passkeyButton, passwordField, renderLogin, signInButton,
  tenantField, withPassword,
} from './-loginPage'
import { restoreLocation, stubLocation } from '@/test/location'

let assign: ReturnType<typeof stubLocation>

beforeEach(() => {
  vi.clearAllMocks()
  gates.on = false
  localStorage.clear()
  vi.mocked(isWebAuthnSupported).mockReturnValue(true)
  assign = stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.unstubAllEnvs()
})

describe('sign-in: the start step', () => {
  it('leads with the passkey, then the password, with no SSO button', async () => {
    await renderLogin()
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })).toBeInTheDocument()
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(passkeyButton().compareDocumentPosition(withPassword())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(passkeyButton()).toHaveAttribute('type', 'submit')
    expect(screen.queryByTestId('login-sso')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
  })

  it('is a form named by its heading, and leaves checking to the page', async () => {
    await renderLogin()
    const form = screen.getByRole('form', { name: 'Sign in to SeDoc' })
    expect(form).toHaveAttribute('novalidate')
  })

  it('locks the chip for ?tenant= and focuses the email', async () => {
    await renderLogin('/login?tenant=globex')
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('globex')
    expect(emailField()).toHaveFocus()
  })

  it('focuses the empty tenant input when nothing names a tenant', async () => {
    await renderLogin()
    expect(tenantField()).toHaveValue('')
    expect(tenantField()).toHaveFocus()
  })

  it('keeps an all-digit slug from a link, which the router hands over as a number', async () => {
    await renderLogin('/login?tenant=2024')
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('2024')
  })

  it('skips to the password step without WebAuthn: no passkey button anywhere', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(false)
    await renderLogin()
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in with password' })).toBeInTheDocument()
    expect(screen.queryByTestId('login-passkey')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-use-passkey')).not.toBeInTheDocument()
  })

  it('checks the tenant before a passkey ceremony, and focuses the empty input', async () => {
    await renderLogin()
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    fireEvent.click(passkeyButton())
    expect(loginWithPasskey).not.toHaveBeenCalled()
    expect(tenantField()).toHaveFocus()
    expect(tenantField()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Enter a valid tenant ID.')).toBeInTheDocument()
  })

  it('checks the email before a passkey ceremony, and focuses it', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.click(passkeyButton())
    expect(loginWithPasskey).not.toHaveBeenCalled()
    expect(emailField()).toHaveFocus()
    expect(emailField()).toHaveAttribute('aria-invalid', 'true')
  })

  it('checks a typed email on blur, but not an empty one', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.blur(emailField())
    expect(emailField()).not.toHaveAttribute('aria-invalid')
    fireEvent.change(emailField(), { target: { value: 'alice' } })
    fireEvent.blur(emailField())
    expect(emailField()).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    expect(emailField()).not.toHaveAttribute('aria-invalid')
  })

  it('submits the passkey on Enter', async () => {
    vi.mocked(loginWithPasskey).mockResolvedValue({ user: signedInUser } as never)
    await renderLogin('/login?tenant=globex')
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    fireEvent.submit(screen.getByRole('form'))
    await waitFor(() => expect(loginWithPasskey).toHaveBeenCalledWith({ tenant_slug: 'globex', email: 'alice@example.com' }))
  })

  it('keeps the tenant and the email across steps', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    fireEvent.click(withPassword())
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(emailField()).toHaveValue('alice@example.com')
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('globex')
  })
})

describe('sign-in: the password step', () => {
  const open = async (path = '/login?tenant=globex') => {
    await renderLogin(path)
    fireEvent.change(emailField(), { target: { value: 'alice@example.com' } })
    fireEvent.click(withPassword())
  }

  it('shows the password, the reset link and the way back', async () => {
    await open()
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in with password' })).toBeInTheDocument()
    expect(passwordField()).toHaveAttribute('autocomplete', 'current-password')
    expect(emailField()).toHaveAttribute('autocomplete', 'username')
    expect(emailField()).toHaveAttribute('name', 'login-email')
    // The tenant goes along, so the reset form doesn't ask for it again (A M-7).
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password?tenant=globex')
    expect(signInButton()).toHaveAttribute('type', 'submit')
    expect(screen.getByTestId('login-use-passkey')).toHaveTextContent('Use a passkey instead')
  })

  it('focuses the password when the email is valid', async () => {
    await open()
    expect(passwordField()).toHaveFocus()
  })

  it('focuses the email when it is not', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.click(withPassword())
    expect(emailField()).toHaveFocus()
  })

  it('"Use a passkey instead" lands on the passkey (seat A M-2): the opener rule is for Back', async () => {
    await open()
    fireEvent.click(screen.getByTestId('login-use-passkey'))
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(passkeyButton()).toHaveFocus()
  })

  it('lands on the email instead when the email would stop the passkey', async () => {
    await renderLogin('/login?tenant=globex')
    fireEvent.change(emailField(), { target: { value: 'alice@' } })
    fireEvent.click(withPassword())
    fireEvent.click(screen.getByTestId('login-use-passkey'))
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(emailField()).toHaveFocus()
  })

  it('checks the tenant and the email before it sends the password', async () => {
    await renderLogin()
    fireEvent.click(withPassword())
    fireEvent.change(passwordField(), { target: { value: 'correct-horse' } })
    fireEvent.click(signInButton())
    expect(login).not.toHaveBeenCalled()
    expect(tenantField()).toHaveFocus()
  })

  it('asks for a password instead of spending an attempt on an empty one', async () => {
    await open()
    fireEvent.click(signInButton())
    expect(login).not.toHaveBeenCalled()
    expect(passwordField()).toHaveFocus()
    expect(passwordField()).toHaveAttribute('aria-invalid', 'true')
  })

  it('signs in on the password and writes the tenant only then', async () => {
    vi.mocked(login).mockResolvedValue({ user: signedInUser } as never)
    await open()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
    await userEvent.type(passwordField(), 'correct-horse{Enter}')
    await waitFor(() => expect(login).toHaveBeenCalledWith('alice@example.com', 'correct-horse', 'globex'))
    await waitFor(() => expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex'))
  })

  it('holds a typed tenant in an input across steps: only a resolved one is a chip', async () => {
    await renderLogin()
    fireEvent.change(tenantField(), { target: { value: 'initech' } })
    fireEvent.click(withPassword())
    expect(tenantField()).toHaveValue('initech')
    expect(screen.queryByTestId('tenant-chip')).not.toBeInTheDocument()
  })

  it('hides the backlog controls while their gates are off', async () => {
    await open()
    expect(screen.queryByText('Keep me signed in on this device')).not.toBeInTheDocument()
    expect(screen.queryByText('Email me a sign-in link instead')).not.toBeInTheDocument()
  })

  it('shows them with the gates on', async () => {
    gates.on = true
    await open()
    expect(screen.getByLabelText('Keep me signed in on this device')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Email me a sign-in link instead' })).toBeInTheDocument()
  })

  it('"Use a passkey instead" goes to the start step even after a detour through "Check your email"', async () => {
    gates.on = true
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link instead' }))
    expect(card()).toHaveAttribute('data-step', 'sent')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with password' }))
    expect(card()).toHaveAttribute('data-step', 'password')
    fireEvent.click(screen.getByTestId('login-use-passkey'))
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(passkeyButton()).toHaveFocus()
  })
})

describe('sign-in: single sign-on', () => {
  const path = '/login?tenant=globex&sso=oidc'

  it('offers SSO on the start step of a link', async () => {
    await renderLogin(path)
    expect(screen.getByTestId('login-sso')).toHaveTextContent('Single sign-on (SSO)')
    expect(assign).not.toHaveBeenCalled()
  })

  it('names the tenant, focuses Continue, and goes only on the click', async () => {
    await renderLogin(path)
    fireEvent.click(screen.getByTestId('login-sso'))
    expect(screen.getByRole('heading', { level: 1, name: 'Single sign-on' })).toBeInTheDocument()
    expect(card().querySelector('bdi[dir="ltr"]')).toHaveTextContent('globex')
    const go = screen.getByTestId('login-sso-continue')
    expect(go).toHaveFocus()
    expect(assign).not.toHaveBeenCalled()
    fireEvent.click(go)
    expect(assign).toHaveBeenCalledWith('/api/v1/auth/oidc/globex/login')
  })

  it('needs a tenant, not an email', async () => {
    await renderLogin(path)
    fireEvent.click(screen.getByTestId('tenant-change'))
    fireEvent.change(tenantField(), { target: { value: 'not a slug' } })
    fireEvent.click(screen.getByTestId('login-sso'))
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(tenantField()).toHaveFocus()
  })

  it('comes back to the SSO button', async () => {
    await renderLogin(path)
    fireEvent.click(screen.getByTestId('login-sso'))
    fireEvent.click(screen.getByTestId('login-other-way'))
    expect(card()).toHaveAttribute('data-step', 'start')
    expect(screen.getByTestId('login-sso')).toHaveFocus()
  })

  it('still offers a way back from the password step without passkeys', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(false)
    await renderLogin(path)
    expect(screen.queryByTestId('login-passkey')).not.toBeInTheDocument()
    expect(withPassword()).toHaveAttribute('type', 'submit')
    fireEvent.click(withPassword())
    fireEvent.click(screen.getByTestId('login-other-way'))
    expect(screen.getByTestId('login-sso')).toBeInTheDocument()
    expect(withPassword()).toHaveFocus()
  })
})
