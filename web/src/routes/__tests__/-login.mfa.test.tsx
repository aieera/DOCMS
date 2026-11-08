// The second-factor steps on the real page: what the picker, the code and the recovery code show, and
// where focus lands on entry, after Back and after a refused code. Axe, literals and RTL are in
// -login.mfa.a11y.test.tsx; the rules behind them in components/auth/__tests__/useSignIn.mfa*.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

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
  verifyRecoveryCode: vi.fn(),
}))
vi.mock('@/api/mfa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/mfa')>()),
  listEnrolledMethodsByMFASession: vi.fn(),
  startEmailOTP: vi.fn(),
  startSMSOTP: vi.fn(),
  startPushChallenge: vi.fn(),
  verifyPushChallenge: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import { verifyMFA, verifyRecoveryCode } from '@/api/auth'
import { listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP, verifyPushChallenge } from '@/api/mfa'
import { authBody, axiosFailure, mfaMethod as M } from '@/test/authFixtures'
import { restoreLocation, stubLocation } from '@/test/location'
import { card, passwordField, reachChallenge } from './-loginPage'

const code = () => screen.getByTestId('mfa-code')
const verifyButton = () => screen.getByRole('button', { name: 'Verify and continue' })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([])
  vi.mocked(startEmailOTP).mockResolvedValue(undefined)
  stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.unstubAllEnvs()
})

describe('sign-in: the method picker', () => {
  it('lists the methods in the server\'s order, by name, with the destination left to right', async () => {
    await reachChallenge([M.totp, M.email, M.sms])
    expect(screen.getByRole('form', { name: 'Two-step verification' })).toHaveAttribute('data-testid', 'mfa-picker')
    const rows = [...document.querySelectorAll('[data-testid^="mfa-pick-"]')]
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['mfa-pick-totp', 'mfa-pick-email', 'mfa-pick-sms'])
    expect(rows.map((r) => r.querySelector('.font-medium')?.textContent)).toEqual([
      'Authenticator app', 'Email code', 'Text message',
    ])
    const ltr = [...document.querySelectorAll('[data-testid^="mfa-pick-"] bdi[dir="ltr"]')].map((b) => b.textContent)
    expect(ltr).toEqual(['a***e@example.com', '***2671'])
  })

  it('focuses the first row, and Back returns to the password', async () => {
    await reachChallenge([M.totp, M.email])
    expect(screen.getByTestId('mfa-pick-totp')).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(passwordField()).toHaveFocus()
  })

  it('moves focus to the first row left when the one pressed turns out unavailable', async () => {
    vi.mocked(startSMSOTP).mockRejectedValue(axiosFailure(409, authBody.methodUnavailable))
    await reachChallenge([M.email, M.sms])
    const sms = screen.getByTestId('mfa-pick-sms')
    sms.focus()
    fireEvent.click(sms)
    await waitFor(() => expect(screen.queryByTestId('mfa-pick-sms')).not.toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent("That method isn't available right now. Choose another.")
    expect(screen.getByTestId('mfa-pick-email')).toHaveFocus()
  })
})

describe('sign-in: the code', () => {
  it('names the method and where the code went, and focuses a numeric one-time-code field', async () => {
    await reachChallenge([M.totp, M.email])
    fireEvent.click(screen.getByTestId('mfa-pick-email'))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
    expect(screen.getByRole('heading', { level: 1, name: 'Enter the code we emailed you' })).toBeInTheDocument()
    expect(screen.getByTestId('mfa-verify')).toHaveTextContent('We sent a code to a***e@example.com.')
    expect(screen.getByTestId('mfa-verify').querySelector('bdi[dir="ltr"]')).toHaveTextContent('a***e@example.com')
    expect(code()).toHaveAttribute('inputmode', 'numeric')
    expect(code()).toHaveAttribute('autocomplete', 'one-time-code')
    expect(code()).toHaveAttribute('dir', 'ltr')
    expect(code()).toHaveAccessibleName('Verification code')
    expect(code()).toHaveFocus()
  })

  it('offers another method only when there is one', async () => {
    await reachChallenge([])
    expect(screen.getByRole('heading', { level: 1, name: 'Enter the code from your authenticator app' })).toBeInTheDocument()
    expect(screen.getByTestId('mfa-use-recovery')).toBeInTheDocument()
    expect(screen.queryByTestId('mfa-other-method')).not.toBeInTheDocument()
  })

  it('"Use a different method" returns to the picker, on the row that opened the code', async () => {
    await reachChallenge([M.totp, M.email])
    fireEvent.click(screen.getByTestId('mfa-pick-email'))
    await waitFor(() => expect(screen.getByTestId('mfa-other-method')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('mfa-other-method'))
    expect(card()).toHaveAttribute('data-step', 'mfa-picker')
    expect(screen.getByTestId('mfa-pick-email')).toHaveFocus()
  })

  it('keeps digits only, Arabic-Indic ones included', async () => {
    await reachChallenge([])
    fireEvent.change(code(), { target: { value: '12 3-٤٥٦' } })
    expect(code()).toHaveValue('123456')
  })

  it('a short code stays on the page with its reason, and nothing is sent', async () => {
    await reachChallenge([])
    fireEvent.change(code(), { target: { value: '12345' } })
    fireEvent.click(verifyButton())
    expect(code()).toHaveAttribute('aria-invalid', 'true')
    expect(code()).toHaveAccessibleDescription('Enter the whole code.')
    expect(code()).toHaveFocus()
    expect(verifyMFA).not.toHaveBeenCalled()
  })

  it('a refused authenticator code is cleared and its field focused, under the replay hedge', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([M.totp])
    await reachChallenge([])
    fireEvent.change(code(), { target: { value: '123456' } })
    verifyButton().focus()
    fireEvent.click(verifyButton())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
      "That code didn't work. Each code works once, so if you've just used it, wait for the next one and try again.",
    ))
    // The field is cleared by an effect after the alert renders.
    await waitFor(() => expect(code()).toHaveValue(''))
    expect(code()).toHaveFocus()
  })

  it('after the third, the first step says why, with focus on the password', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([M.totp])
    await reachChallenge([])
    for (const n of ['111111', '222222', '333333']) {
      fireEvent.change(code(), { target: { value: n } })
      fireEvent.click(verifyButton())
      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    }
    expect(card()).toHaveAttribute('data-step', 'password')
    expect(screen.getByRole('alert')).toHaveTextContent('Your sign-in took too long or had too many tries. Start again.')
    expect(passwordField()).toHaveFocus()
  })

  it('push has a note instead of a field, focus on Verify, and a refusal is a quiet "not yet"', async () => {
    vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
    vi.mocked(verifyPushChallenge).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await reachChallenge([M.totp, M.push])
    fireEvent.click(screen.getByTestId('mfa-pick-push'))
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
    expect(screen.getByRole('heading', { level: 1, name: 'Approve the sign-in on your phone' })).toBeInTheDocument()
    expect(screen.queryByTestId('mfa-code')).not.toBeInTheDocument()
    expect(screen.getByTestId('mfa-verify')).toHaveTextContent(
      'Approve the sign-in in the SeDoc app on your phone, then choose Verify and continue.',
    )
    expect(verifyButton()).toHaveFocus()
    fireEvent.click(verifyButton())
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Not approved yet.'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(verifyButton()).toHaveFocus()
  })
})

describe('sign-in: a recovery code', () => {
  const recovery = () => screen.getByTestId('mfa-recovery-code')

  it('opens with its field focused, monospaced and left to right; Back returns to the link', async () => {
    await reachChallenge([])
    fireEvent.click(screen.getByTestId('mfa-use-recovery'))
    expect(card()).toHaveAttribute('data-step', 'mfa-recovery')
    expect(screen.getByRole('heading', { level: 1, name: 'Use a recovery code' })).toBeInTheDocument()
    expect(recovery()).toHaveAccessibleName('Recovery code')
    expect(recovery()).toHaveClass('font-mono')
    expect(recovery()).toHaveAttribute('dir', 'ltr')
    expect(recovery()).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(card()).toHaveAttribute('data-step', 'mfa-verify')
    expect(screen.getByTestId('mfa-use-recovery')).toHaveFocus()
  })

  it('sends a whole code as the server stores it, and refuses a partial one', async () => {
    vi.mocked(verifyRecoveryCode).mockReturnValue(new Promise(() => {}))
    await reachChallenge([])
    fireEvent.click(screen.getByTestId('mfa-use-recovery'))
    fireEvent.change(recovery(), { target: { value: 'abcd-efg' } })
    fireEvent.click(verifyButton())
    expect(recovery()).toHaveAccessibleDescription('Enter the whole code.')
    expect(verifyRecoveryCode).not.toHaveBeenCalled()
    fireEvent.change(recovery(), { target: { value: 'abcd-efgh' } })
    expect(recovery()).not.toHaveAttribute('aria-invalid')
    fireEvent.click(verifyButton())
    expect(verifyRecoveryCode).toHaveBeenCalledWith('tok', 'ABCDEFGH')
  })
})
