// The code step on the real page, method by method: emailed and texted codes, sending one again, the
// ways on held while a request runs, and the field after a refusal the page can't explain. The
// picker, focus on entry and the recovery step are in -login.mfa.test.tsx.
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
  verifyEmailOTP: vi.fn(),
  verifySMSOTP: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import { verifyMFA, verifyRecoveryCode } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP, verifyEmailOTP, verifySMSOTP,
} from '@/api/mfa'
import { authBody, axiosFailure, axiosNetworkFailure, mfaMethod as M } from '@/test/authFixtures'
import { restoreLocation, stubLocation } from '@/test/location'
import { card, reachChallenge } from './-loginPage'

const code = () => screen.getByTestId('mfa-code')
const verifyButton = () => screen.getByRole('button', { name: 'Verify and continue' })
const unauthorized = () => axiosFailure(401, authBody.unauthorized)

async function onCode(methods: Parameters<typeof reachChallenge>[0], m: 'email' | 'sms' | 'push') {
  await reachChallenge(methods)
  fireEvent.click(screen.getByTestId(`mfa-pick-${m}`))
  await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
}
function send(value: string) {
  fireEvent.change(code(), { target: { value } })
  fireEvent.click(verifyButton())
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([M.totp])
  vi.mocked(startEmailOTP).mockResolvedValue(undefined)
  vi.mocked(startSMSOTP).mockResolvedValue(undefined)
  vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
  stubLocation()
})
afterEach(() => {
  restoreLocation()
  vi.unstubAllEnvs()
})

describe('sign-in: emailed and texted codes', () => {
  it('a refused emailed code keeps the plain sentence: it can\'t be waited out', async () => {
    vi.mocked(verifyEmailOTP).mockRejectedValue(unauthorized())
    await onCode([M.email], 'email')
    send('123456')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("That code didn't work. Check it and try again."))
    await waitFor(() => expect(code()).toHaveValue(''))
    expect(code()).toHaveFocus()
  })

  it('an emailed code is six digits: five stay on the page with the reason', async () => {
    await onCode([M.email], 'email')
    send('12345')
    expect(code()).toHaveAccessibleDescription('Enter the whole code.')
    expect(verifyEmailOTP).not.toHaveBeenCalled()
  })

  it('a texted code of four digits goes, to the SMS route', async () => {
    vi.mocked(verifySMSOTP).mockReturnValue(new Promise(() => {}))
    await onCode([M.sms], 'sms')
    send('0000')
    expect(verifySMSOTP).toHaveBeenCalledWith('tok', '0000')
    expect(verifyEmailOTP).not.toHaveBeenCalled()
  })
})

describe('sign-in: sending a code again', () => {
  it('a lone emailed method can send a new one; the note says the earlier one stops working', async () => {
    await onCode([M.email], 'email')
    expect(screen.queryByTestId('mfa-other-method')).not.toBeInTheDocument()
    fireEvent.change(code(), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(
      'We sent a new code. The earlier one no longer works.',
    ))
    expect(startEmailOTP).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(code()).toHaveValue(''))
    expect(code()).toHaveFocus()
  })

  it('a texted one says to use the newest: Twilio Verify decides whether the earlier one still works', async () => {
    await onCode([M.totp, M.sms], 'sms')
    fireEvent.click(screen.getByTestId('mfa-resend'))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(
      'We sent a new code. Use the newest one: the earlier one may no longer work.',
    ))
    expect(startSMSOTP).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('mfa-other-method')).toBeInTheDocument()
  })

  it('is not offered for the authenticator app, which sends nothing', async () => {
    await reachChallenge([])
    expect(screen.queryByTestId('mfa-resend')).not.toBeInTheDocument()
  })

  it('nor for push', async () => {
    await onCode([M.totp, M.push], 'push')
    expect(screen.queryByTestId('mfa-resend')).not.toBeInTheDocument()
  })
})

describe('sign-in: while a code is being checked', () => {
  it('holds the ways on, so the answer can\'t land on another step', async () => {
    vi.mocked(verifyEmailOTP).mockReturnValue(new Promise(() => {}))
    await onCode([M.totp, M.email], 'email')
    send('123456')
    for (const id of ['mfa-resend', 'mfa-use-recovery', 'mfa-other-method']) {
      expect(screen.getByTestId(id)).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(screen.getByTestId(id))
    }
    expect(card()).toHaveAttribute('data-step', 'mfa-verify')
    expect(startEmailOTP).toHaveBeenCalledTimes(1)
  })

  it('holds Back on the recovery step too', async () => {
    vi.mocked(verifyRecoveryCode).mockReturnValue(new Promise(() => {}))
    await reachChallenge([])
    fireEvent.click(screen.getByTestId('mfa-use-recovery'))
    fireEvent.change(screen.getByTestId('mfa-recovery-code'), { target: { value: 'ABCDEFGH' } })
    fireEvent.click(verifyButton())
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(back)
    expect(card()).toHaveAttribute('data-step', 'mfa-recovery')
  })
})

describe('sign-in: after a refusal', () => {
  it('a 409 on a code returns to the picker, on the first method left', async () => {
    vi.mocked(verifyEmailOTP).mockRejectedValue(axiosFailure(409, authBody.methodUnavailable))
    await onCode([M.totp, M.email], 'email')
    send('123456')
    await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-picker'))
    expect(screen.queryByTestId('mfa-pick-email')).not.toBeInTheDocument()
    expect(screen.getByTestId('mfa-pick-totp')).toHaveFocus()
  })

  it('a refused code whose session check failed is cleared anyway, so Verify can\'t resend it', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(unauthorized())
    vi.mocked(listEnrolledMethodsByMFASession).mockRejectedValue(axiosNetworkFailure)
    await reachChallenge([])
    send('123456')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Can't reach SeDoc"))
    await waitFor(() => expect(code()).toHaveValue(''))
    expect(code()).toHaveFocus()
  })

  it('a 500 on a live session keeps the code: it may still be good', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(500, authBody.internal))
    await reachChallenge([])
    send('123456')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("SeDoc couldn't sign you in right now."))
    expect(code()).toHaveValue('123456')
  })
})
