// /accept-invite when the request fails without killing the link: one inline alert, the server's
// own bodies (src/test/authFixtures.ts), the focus back in the password, a 429 holding the button
// until Retry-After (the sign-in step's rule), and a pending request that keeps the focus.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import i18n from 'i18next'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: p, ...opts } as never),
  }
})
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  acceptInvite: vi.fn(),
}))

import { acceptInvite } from '@/api/auth'
import { authBody, axiosFailure, axiosNetworkFailure, CORRELATION_ID } from '@/test/authFixtures'
import { confirmPassword, flush, GOOD_PASSWORD, newPassword, typePasswords } from './-authRoute'
import { ACTIVATED, activate, activateButton, open } from './-acceptInvitePage'

beforeEach(() => {
  vi.mocked(acceptInvite).mockReset().mockResolvedValue(ACTIVATED)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('/accept-invite — other failures', () => {
  it.each([
    ['too short', authBody.passwordLength],
    ['too plain', authBody.passwordMix],
  ])('a password the server calls %s points at the rules and focuses the password', async (_name, body) => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(400, body))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    expect(await screen.findByRole('alert')).toHaveTextContent("That password doesn't meet the rules below.")
    expect(screen.queryByText(body.message)).not.toBeInTheDocument()
    await waitFor(() => expect(newPassword()).toHaveFocus())
  })

  it('a 500 keeps the form, gives the reference, and says nothing about signing in', async () => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(500, authBody.internal))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("SeDoc couldn't finish that right now. Try again in a moment.")
    expect(alert).toHaveTextContent(CORRELATION_ID)
    expect(alert).not.toHaveTextContent(/sign/i)
    await waitFor(() => expect(newPassword()).toHaveFocus())
  })

  it('a 429 says when to try again, with no reference', async () => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Too many attempts from this network. Try again in 30 seconds.')
    expect(alert).not.toHaveTextContent(CORRELATION_ID)
  })

  it('no response reads as the connection', async () => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosNetworkFailure)
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach SeDoc.")
  })

  it('clears the alert on edit', async () => {
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(500, authBody.internal))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await screen.findByRole('alert')
    fireEvent.change(confirmPassword(), { target: { value: 'x' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('clears the alert when a retry starts, so the same failure is announced again', async () => {
    vi.mocked(acceptInvite).mockRejectedValueOnce(axiosFailure(500, authBody.internal))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await screen.findByRole('alert')
    vi.mocked(acceptInvite).mockReturnValue(new Promise(() => {}))
    activate()
    await flush()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('/accept-invite — a 429 holds the button until Retry-After', () => {
  it('disables Activate and keeps the alert through an edit; the end of the wait gives both back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(acceptInvite).mockRejectedValue(axiosFailure(429, authBody.ipLimited, { 'retry-after': '30' }))
    await open()
    typePasswords(GOOD_PASSWORD)
    activate()
    await flush()
    expect(screen.getByRole('alert')).toHaveTextContent('Try again in 30 seconds.')
    expect(activateButton()).toBeDisabled()
    expect(newPassword()).toHaveFocus() // handed on before the button went disabled

    fireEvent.change(confirmPassword(), { target: { value: 'x' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Try again in 30 seconds.')
    fireEvent.change(confirmPassword(), { target: { value: GOOD_PASSWORD } })
    fireEvent.submit(newPassword().closest('form') as HTMLFormElement) // Enter in a field
    await flush()
    expect(acceptInvite).toHaveBeenCalledTimes(1)

    await act(async () => { vi.advanceTimersByTime(29_999) })
    expect(activateButton()).toBeDisabled()
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(activateButton()).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('/accept-invite — while the request is out', () => {
  it('keeps the pressed button focused: busy and aria-disabled, never disabled', async () => {
    vi.mocked(acceptInvite).mockReturnValue(new Promise(() => {}))
    await open()
    typePasswords(GOOD_PASSWORD)
    activateButton().focus()
    activate()
    await flush()
    expect(activateButton()).toHaveAttribute('aria-busy', 'true')
    expect(activateButton()).toHaveAttribute('aria-disabled', 'true')
    expect(activateButton()).toBeEnabled()
    expect(activateButton()).toHaveFocus()
  })
})
