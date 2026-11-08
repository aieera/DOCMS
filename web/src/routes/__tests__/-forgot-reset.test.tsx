// /forgot-password and /reset-password. Nothing emails a reset link yet (BB-604), so both pages sit
// behind `auth.passwordReset`: while it is off neither shows a field or calls the server, and each
// case here runs with the gate stated. Failure bodies are the server's own (src/test/authFixtures.ts).
// Axe and the literal-text check: -forgot-reset.states.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import i18n from 'i18next'

const gate = vi.hoisted(() => ({ on: false }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: p, ...opts } as never),
  }
})
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: (cap: Parameters<typeof actual.can>[0]) => (cap === 'auth.passwordReset' ? gate.on : actual.can(cap)) }
})
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
}))

import { forgotPassword, resetPassword } from '@/api/auth'
import { authBody, axiosFailure, CORRELATION_ID } from '@/test/authFixtures'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import {
  confirmPassword, flush, GOOD_PASSWORD, heading, markedOnFocus, newPassword, typePasswords, WRONG_SPECIAL,
} from './-authRoute'
import {
  ASK_ADMIN, emailInput, fillForgot, GENERIC_SENT, openForgot, openReset, sendLink, submitReset, tenantInput, TOKEN,
} from './-forgotResetPage'
import { renderAuthRoute } from './-authRoute'
import { Route as ForgotRoute } from '../forgot-password'

beforeEach(() => {
  gate.on = false
  localStorage.clear()
  vi.mocked(forgotPassword).mockReset().mockResolvedValue(GENERIC_SENT)
  vi.mocked(resetPassword).mockReset().mockResolvedValue(undefined)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/forgot-password — gate off', () => {
  it('sends the reader to an administrator, with no field and no promise of a mail', async () => {
    await openForgot()
    expect(heading()).toHaveTextContent('Reset your password')
    expect(screen.getByText(ASK_ADMIN)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('auth-card').textContent).not.toMatch(/invitation|backend pending|email/i)
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
  })

  it('leaves the focus alone on a fresh load', async () => {
    await openForgot()
    expect(heading()).not.toHaveFocus()
  })

  it('gives the heading the focus when reached from sign-in, whose link went with its page', async () => {
    const router = await renderAuthRoute(ForgotRoute, '/forgot-password', '/login')
    // Started, not awaited, inside act: the navigation resolves on a commit that act holds back.
    act(() => { void router.navigate({ to: '/forgot-password' }) })
    await screen.findByRole('heading', { name: 'Reset your password' })
    await waitFor(() => expect(heading()).toHaveFocus())
  })
})

describe('/forgot-password — gate on', () => {
  beforeEach(() => {
    gate.on = true
  })

  it('asks the server, then shows the sent layout with the wording that names no account', async () => {
    await openForgot()
    fillForgot('acme', 'a@b.co')
    sendLink()
    expect(await screen.findByText(GENERIC_SENT.message)).toBeInTheDocument()
    expect(forgotPassword).toHaveBeenCalledWith('acme', 'a@b.co')
    expect(screen.getByTestId('auth-card').textContent).not.toMatch(/we sent/i)
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
    await waitFor(() => expect(heading()).toHaveFocus())
  })

  it('trims what it sends, as the browser trims an email field', async () => {
    await openForgot()
    fillForgot(' acme ', ' a@b.co ')
    sendLink()
    await waitFor(() => expect(forgotPassword).toHaveBeenCalledWith('acme', 'a@b.co'))
  })

  it('checks the tenant first and focuses it', async () => {
    await openForgot()
    fillForgot('', 'a@b.co')
    sendLink()
    await flush()
    expect(forgotPassword).not.toHaveBeenCalled()
    expect(tenantInput()).toHaveFocus()
    expect(tenantInput()).toHaveAttribute('aria-invalid', 'true')
  })

  it('draws the tenant error before it moves the focus, as sign-in does (flushSync)', async () => {
    await openForgot()
    const marked = markedOnFocus(tenantInput())
    fillForgot('', 'a@b.co')
    emailInput().focus()
    sendLink()
    await flush()
    expect(marked()).toBe('true')
    expect(tenantInput()).toHaveAccessibleDescription(/Enter a valid tenant ID\./)
  })

  it('keeps the tenant sign-in sent along (A M-7), locked, and starts on the email', async () => {
    await renderAuthRoute(ForgotRoute, '/forgot-password', '/forgot-password?tenant=globex')
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('globex')
    expect(emailInput()).toHaveFocus()
  })

  it('checks the email and focuses it', async () => {
    await openForgot()
    fillForgot('acme', 'not-an-address')
    sendLink()
    await flush()
    expect(forgotPassword).not.toHaveBeenCalled()
    expect(emailInput()).toHaveFocus()
    expect(emailInput()).toHaveAttribute('aria-invalid', 'true')
  })

  it('starts on the input when no tenant is known', async () => {
    await openForgot()
    expect(tenantInput()).toHaveFocus()
  })

  it('locks the tenant this device last used and starts on the email', async () => {
    localStorage.setItem(LAST_TENANT_KEY, 'globex')
    await openForgot()
    expect(screen.getByTestId('tenant-chip')).toHaveTextContent('globex')
    expect(emailInput()).toHaveFocus()
  })

  it('holds Send on a 429 until Retry-After, with one alert that outlives an edit, and focuses the email', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(forgotPassword).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '12' }))
    await openForgot()
    fillForgot('acme', 'a@b.co')
    sendLink()
    await flush()
    const send = screen.getByRole('button', { name: /Send reset link/ })
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts from this network. Try again in 12 seconds.')
    expect(send).toBeDisabled()
    expect(emailInput()).toHaveFocus()
    fireEvent.change(emailInput(), { target: { value: 'a@b.com' } })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(12_000) })
    expect(send).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('/reset-password — gate off', () => {
  it('renders the ask-admin content, with no field, and still drops the token from the address', async () => {
    const router = await openReset()
    expect(screen.getByText(ASK_ADMIN)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    await waitFor(() => expect(router.state.location.href).toBe('/reset-password'))
  })
})

describe('/reset-password — gate on', () => {
  beforeEach(() => {
    gate.on = true
  })

  it('renders the invalid-link layout without a token, with the way to a new link', async () => {
    await openReset('/reset-password')
    expect(heading()).toHaveTextContent('This reset link is invalid')
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password')
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login')
  })

  it('takes the token out of the address and the history entry, and still uses it', async () => {
    const router = await openReset()
    await waitFor(() => expect(router.state.location.href).toBe('/reset-password'))
    expect(router.history.length).toBe(1)
    typePasswords(GOOD_PASSWORD)
    submitReset()
    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith(TOKEN, GOOD_PASSWORD))
  })

  it('survives StrictMode running the strip twice', async () => {
    const router = await openReset(undefined, undefined, true)
    await waitFor(() => expect(router.state.location.href).toBe('/reset-password'))
    expect(newPassword()).toBeInTheDocument()
  })

  it('goes to sign-in on the 204, in place of the form: Back skips a link that is used up', async () => {
    const router = await openReset()
    const entries = router.history.length
    typePasswords(GOOD_PASSWORD)
    submitReset()
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.history.length).toBe(entries)
  })

  it('refuses a password the server would refuse out loud, and focuses the field that fails', async () => {
    await openReset()
    typePasswords(WRONG_SPECIAL)
    confirmPassword().focus()
    const marked = markedOnFocus(newPassword())
    submitReset()
    await flush()
    expect(resetPassword).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(newPassword()).toHaveFocus()
    expect(marked()).toBe('true')
    typePasswords(GOOD_PASSWORD, `${GOOD_PASSWORD}x`)
    submitReset()
    await flush()
    expect(resetPassword).not.toHaveBeenCalled()
    expect(confirmPassword()).toHaveFocus()
    expect(confirmPassword()).toHaveAttribute('aria-invalid', 'true')
    expect(newPassword()).not.toHaveAttribute('aria-invalid')
  })

  it.each([
    ['a used or expired token (410)', axiosFailure(410, authBody.resetGone)],
    ['an unknown token (401)', axiosFailure(401, authBody.unauthorized)],
  ])('reads %s as a dead link, with the way to a new one and no reference', async (_name, failure) => {
    vi.mocked(resetPassword).mockRejectedValue(failure)
    await openReset()
    typePasswords(GOOD_PASSWORD)
    submitReset()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('This reset link has expired or was already used.')
    expect(alert).not.toHaveTextContent(CORRELATION_ID)
    const link = screen.getByRole('link', { name: 'Request a new link' })
    expect(link).toHaveAttribute('href', '/forgot-password')
    await waitFor(() => expect(link).toHaveFocus())
  })

  it('keeps that way out while the fields are edited: the link stays dead', async () => {
    vi.mocked(resetPassword).mockRejectedValue(axiosFailure(410, authBody.resetGone))
    await openReset()
    typePasswords(GOOD_PASSWORD)
    submitReset()
    await screen.findByRole('alert')
    fireEvent.change(newPassword(), { target: { value: 'x' } })
    expect(screen.getByRole('link', { name: 'Request a new link' })).toBeInTheDocument()
  })

  it('points a refused password at the rules and focuses the password', async () => {
    vi.mocked(resetPassword).mockRejectedValue(axiosFailure(400, authBody.passwordMix))
    await openReset()
    typePasswords(GOOD_PASSWORD)
    submitReset()
    expect(await screen.findByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    await waitFor(() => expect(newPassword()).toHaveFocus())
  })

  it('gives a 500 its reference, and says nothing about signing in', async () => {
    vi.mocked(resetPassword).mockRejectedValue(axiosFailure(500, authBody.internal))
    await openReset()
    typePasswords(GOOD_PASSWORD)
    submitReset()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(CORRELATION_ID)
    expect(alert).not.toHaveTextContent(/sign/i)
  })
})
