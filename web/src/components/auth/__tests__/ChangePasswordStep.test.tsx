// The "Choose a new password" step of sign-in (spec §6), on the real page: how it is reached from each
// way in, what it shows and asks, what a refusal and an expired sign-in say, and that the token it
// holds is in no address and no storage. The machine's rules are in useSignIn.change.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import i18n from 'i18next'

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
  verifyMFA: vi.fn(),
  changeRequiredPassword: vi.fn(),
}))
vi.mock('@/api/mfa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/mfa')>()),
  listEnrolledMethodsByMFASession: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import arAuth from '../../../../public/locales/ar/auth.json'
import arCommon from '../../../../public/locales/ar/common.json'
import { changeRequiredPassword, login, verifyMFA } from '@/api/auth'
import { listEnrolledMethodsByMFASession } from '@/api/mfa'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { LAST_TENANT_KEY } from '@/lib/lastTenant'
import { useAuthStore } from '@/store/authStore'
import { authBody, axiosFailure, mfaChallengeWith, passwordChangeWith, signedInUser } from '@/test/authFixtures'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { restoreLocation, stubLocation } from '@/test/location'
import { server } from '@/test/mocks/server'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import { card, renderLogin } from '../../../routes/__tests__/-loginPage'
import { confirmPassword, newPassword, typePasswords } from '../../../routes/__tests__/-authRoute'

// A token nobody would type: the leak checks look for it everywhere.
const TOKEN = 'chg-9f3a-never-in-a-url'
const GOOD = 'Brand-new-Pass1!'

const field = (type: string) => document.querySelector(`input[type=${type}]`) as HTMLInputElement
const submit = () => fireEvent.click(document.querySelector('button[type=submit]') as HTMLButtonElement)

/** A password sign-in the server answers with the change token (or whatever `answer` is). */
async function reachChange(answer: unknown = passwordChangeWith(TOKEN), wrap?: Parameters<typeof renderLogin>[1]) {
  vi.mocked(login).mockResolvedValueOnce(answer as never)
  await renderLogin('/login?tenant=globex', wrap)
  fireEvent.change(field('email'), { target: { value: 'alice@example.com' } })
  fireEvent.change(field('password'), { target: { value: 'temporary-Pass1!' } })
  fireEvent.submit(field('password').form as HTMLFormElement)
  await waitFor(() => expect(login).toHaveBeenCalledTimes(1))
}
const reachStep = async (wrap?: Parameters<typeof renderLogin>[1]) => {
  await reachChange(passwordChangeWith(TOKEN), wrap)
  await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  vi.mocked(isWebAuthnSupported).mockReturnValue(false)
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([])
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false })
  stubLocation()
})
afterEach(async () => {
  restoreLocation()
  vi.unstubAllEnvs()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('sign-in: reaching the step', () => {
  it('a password sign-in shows it, and signs nobody in', async () => {
    await reachStep()
    expect(screen.getByRole('heading', { level: 1, name: 'Choose a new password' })).toBeInTheDocument()
    expect(screen.getByRole('form', { name: 'Choose a new password' })).toHaveAttribute('novalidate')
    expect(screen.getByRole('form')).toHaveTextContent('administrator')
    expect(screen.getByRole('form')).toHaveTextContent('temporary password')
    expect(newPassword()).toHaveFocus()
    expect(confirmPassword()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set password and sign in' })).toBeInTheDocument()
    expect(changeRequiredPassword).not.toHaveBeenCalled()
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(screen.queryByText('dashboard')).not.toBeInTheDocument()
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBeNull()
  })

  it('a second factor that was the last one shows it', async () => {
    vi.mocked(verifyMFA).mockResolvedValue(passwordChangeWith(TOKEN) as never)
    await reachChange(mfaChallengeWith([]))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
    fireEvent.change(screen.getByTestId('mfa-code'), { target: { value: '123456' } })
    fireEvent.submit(screen.getByTestId('mfa-verify'))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
    expect(screen.queryByText('dashboard')).not.toBeInTheDocument()
  })

  it('a passkey sign-in shows it', async () => {
    vi.mocked(isWebAuthnSupported).mockReturnValue(true)
    vi.mocked(loginWithPasskey).mockResolvedValue(passwordChangeWith(TOKEN) as never)
    await renderLogin('/login?tenant=globex')
    fireEvent.change(field('email'), { target: { value: 'alice@example.com' } })
    fireEvent.click(screen.getByTestId('login-passkey'))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })

  it('an answer with the flag and no token is a server fault, and the password step stays', async () => {
    await reachChange(passwordChangeWith(null))
    expect(await screen.findByRole('alert')).toHaveTextContent("SeDoc couldn't sign you in right now. Try again in a moment.")
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(useAuthStore.getState().isAuthenticated).toBe(false)
  })
})

describe('sign-in: the step\'s rules', () => {
  it('lists the rules of the tenant that is signing in, not the defaults', async () => {
    const asked: (string | null)[] = []
    server.use(
      http.get('*/api/v1/auth/password-policy', ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('tenant'))
        return HttpResponse.json({
          min_length: 16, require_upper: false, require_lower: true, require_digit: false, require_special: false,
        })
      }),
    )
    await reachStep()
    expect(await screen.findByText('16 to 72 characters')).toBeInTheDocument()
    expect(screen.getByText('A lowercase letter')).toBeInTheDocument()
    expect(screen.queryByText('An uppercase letter')).not.toBeInTheDocument()
    expect(screen.queryByText('A number')).not.toBeInTheDocument()
    expect(asked).toContain('globex')
  })

  it('holds the pair to those rules before anything is sent', async () => {
    server.use(
      http.get('*/api/v1/auth/password-policy', () =>
        HttpResponse.json({
          min_length: 16, require_upper: false, require_lower: true, require_digit: false, require_special: false,
        }),
      ),
    )
    await reachStep()
    await screen.findByText('16 to 72 characters')
    // Fifteen lowercase letters: right for the defaults' length rule only by accident, short for this tenant.
    typePasswords('abcdefghijklmno')
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(changeRequiredPassword).not.toHaveBeenCalled()
    expect(newPassword()).toHaveAttribute('aria-invalid', 'true')
    expect(newPassword()).toHaveFocus()
  })

  it('a pair that does not match is refused here, on the confirmation', async () => {
    await reachStep()
    typePasswords(GOOD, `${GOOD}x`)
    submit()
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(changeRequiredPassword).not.toHaveBeenCalled()
    expect(confirmPassword()).toHaveAttribute('aria-invalid', 'true')
    expect(confirmPassword()).toHaveFocus()
  })
})

describe('sign-in: choosing the password', () => {
  it('sends the token with the new password once, then signs in like any sign-in', async () => {
    vi.mocked(changeRequiredPassword).mockResolvedValue({ user: signedInUser } as never)
    await reachStep()
    typePasswords(GOOD)
    submit()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
    expect(changeRequiredPassword).toHaveBeenCalledWith(TOKEN, GOOD)
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(useAuthStore.getState().tenantId).toBe(signedInUser.tenant_id)
    expect(localStorage.getItem(LAST_TENANT_KEY)).toBe('globex')
  })

  it('a second press while the first is out sends nothing more', async () => {
    let finish!: (v: unknown) => void
    vi.mocked(changeRequiredPassword).mockReturnValue(new Promise((r) => { finish = r }) as never)
    await reachStep()
    typePasswords(GOOD)
    submit()
    await waitFor(() => expect(changeRequiredPassword).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Set password and sign in' })).toHaveAttribute('aria-disabled', 'true')
    submit()
    await act(async () => { finish({ user: signedInUser }) })
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
  })

  it('a refused password says why, marks and focuses the field, and the next try uses the same token', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(400, authBody.passwordSameAsTemporary))
    await reachStep()
    typePasswords(GOOD)
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This password doesn't meet the rules, or it is the same as your temporary password.",
    )
    expect(card()).toHaveAttribute('data-step', 'change-password')
    expect(newPassword()).toHaveAttribute('aria-invalid', 'true')
    expect(newPassword()).toHaveFocus()
    expect(newPassword()).toHaveValue(GOOD)

    vi.mocked(changeRequiredPassword).mockResolvedValueOnce({ user: signedInUser } as never)
    typePasswords(`${GOOD}2`)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    submit()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(changeRequiredPassword).toHaveBeenLastCalledWith(TOKEN, `${GOOD}2`)
  })

  it('says a failure of the network in the existing words, and keeps the form', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce({ isAxiosError: true, message: 'Network Error' })
    await reachStep()
    typePasswords(GOOD)
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach SeDoc. Check your connection and try again.")
    expect(newPassword()).toHaveValue(GOOD)
    expect(newPassword()).toHaveFocus()
  })

  it('a wait after too many attempts shows the existing sentence and holds the button', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    await reachStep()
    typePasswords(GOOD)
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many sign-in attempts from this network. Try again in 30 seconds.')
    expect(screen.getByRole('button', { name: 'Set password and sign in' })).toBeDisabled()
    expect(newPassword()).toHaveFocus()
  })
})

describe('sign-in: an expired sign-in', () => {
  it('says so, offers the way back, and drops the token', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await reachStep()
    typePasswords(GOOD)
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('This sign-in has expired. Sign in again.')
    // The form has nothing left to send: its fields and its submit go, the way back takes the focus.
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    const again = screen.getByRole('button', { name: 'Sign in again' })
    expect(again).toHaveFocus()
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)

    fireEvent.click(again)
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'password'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(changeRequiredPassword).toHaveBeenCalledTimes(1)
  })

  it('the next sign-in is a new token, spent on its own', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(401, authBody.unauthorized))
    await reachStep()
    typePasswords(GOOD)
    submit()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'password'))

    vi.mocked(login).mockResolvedValueOnce(passwordChangeWith('chg-second') as never)
    vi.mocked(changeRequiredPassword).mockResolvedValueOnce({ user: signedInUser } as never)
    fireEvent.change(field('password'), { target: { value: 'temporary-Pass1!' } })
    fireEvent.submit(field('password').form as HTMLFormElement)
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
    typePasswords(GOOD)
    submit()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(changeRequiredPassword).toHaveBeenLastCalledWith('chg-second', GOOD)
  })
})

describe('sign-in: leaving the step', () => {
  it('Back returns to the password step and drops the token', async () => {
    await reachStep()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(changeRequiredPassword).not.toHaveBeenCalled()
  })
})

describe('sign-in: the token is only in memory', () => {
  it('is in no address, no storage and no text of the page, before and after a refusal', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(400, authBody.passwordMix))
    await reachChange()
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
    const everywhere = () => [
      window.location.href,
      document.location.search,
      JSON.stringify(Object.fromEntries(Object.entries(localStorage))),
      JSON.stringify(Object.fromEntries(Object.entries(sessionStorage))),
      document.body.innerHTML,
    ]
    for (const place of everywhere()) expect(place).not.toContain(TOKEN)

    typePasswords(GOOD)
    submit()
    await screen.findByRole('alert')
    for (const place of everywhere()) expect(place).not.toContain(TOKEN)
  })

  it('is not in the router\'s location either', async () => {
    vi.mocked(login).mockResolvedValueOnce(passwordChangeWith(TOKEN) as never)
    const router = await renderLogin('/login?tenant=globex')
    fireEvent.change(field('email'), { target: { value: 'alice@example.com' } })
    fireEvent.change(field('password'), { target: { value: 'temporary-Pass1!' } })
    fireEvent.submit(field('password').form as HTMLFormElement)
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'change-password'))
    expect(router.state.location.href).toBe('/login?tenant=globex')
    expect(JSON.stringify(router.state.location)).not.toContain(TOKEN)
  })
})

describe('sign-in: the step under axe and in other languages', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    await reachStep((ui) => inMode(ui, mode))
    await expectNoAxeViolations(document.body)
  })

  it('has none with the refusal showing, and renders no literal text', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(400, authBody.passwordMix))
    await installPseudoLocale()
    await reachStep()
    expect(findLiteralText(card())).toEqual([])
    typePasswords(GOOD)
    submit()
    await screen.findByRole('alert')
    expect(findLiteralText(card())).toEqual([])
    await expectNoAxeViolations(document.body)
  })

  it('has none on the expired state either, and it too is catalogue words only', async () => {
    vi.mocked(changeRequiredPassword).mockRejectedValueOnce(axiosFailure(401, authBody.unauthorized))
    await installPseudoLocale()
    await reachStep()
    typePasswords(GOOD)
    submit()
    await screen.findByRole('alert')
    expect(findLiteralText(card())).toEqual([])
    await expectNoAxeViolations(document.body)
  })

  it('speaks Arabic: its heading, its lead, its submit, and both alerts', async () => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    vi.mocked(changeRequiredPassword)
      .mockRejectedValueOnce(axiosFailure(400, authBody.passwordMix))
      .mockRejectedValueOnce(axiosFailure(401, authBody.unauthorized))
    await reachStep()
    expect(screen.getByRole('heading', { level: 1, name: arAuth.change.title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: arAuth.change.submit })).toBeInTheDocument()
    expect(screen.getByRole('form')).toHaveTextContent(arAuth.change.lead)
    // The labels are Arabic here, so the English helper's cannot find the fields.
    const typeArabic = (password: string) => {
      fireEvent.change(screen.getByLabelText(arAuth.field.new_password), { target: { value: password } })
      fireEvent.change(screen.getByLabelText(arAuth.field.confirm_password), { target: { value: password } })
    }
    typeArabic(GOOD)
    submit()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(arAuth.change.policy_refused))
    typeArabic(`${GOOD}2`)
    submit()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(arAuth.error.change_expired))
    expect(screen.getByRole('button', { name: arAuth.change.sign_in_again })).toBeInTheDocument()
  })
})
