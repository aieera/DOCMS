// Other verification methods, moved from /settings/security/mfa: the real section and frame against
// GET and DELETE /auth/mfa/methods as the handler answers them. Remove shows for email and SMS only
// (PF-15): the server answers 204 for totp and push and changes nothing (service/mfa_methods.go:655).
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ALL_METHODS, EMAIL_MASK, PHONE_MASK, cardBody, mockSecurityCards } from './securityCardsFixtures'
import { held, openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const card = () => screen.getByTestId('other-methods-card')
const list = () => screen.findByTestId('mfa-method-list')
const removeFor = (name: string) => screen.queryByRole('button', { name: `Remove ${name}` })

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('the methods', () => {
  it('lists them in the server order, named and rated, with no re-sort', async () => {
    mockSecurityCards({ methods: ALL_METHODS })
    await openSecurity()
    const rows = within(await list()).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'mfa-method-passkey', 'mfa-method-totp', 'mfa-method-push', 'mfa-method-email', 'mfa-method-sms',
    ])
    expect(rows.map((r) => within(r).getByTestId('status-badge').textContent)).toEqual([
      'Strongest', 'Strong', 'Strong', 'Medium', 'Weak',
    ])
    expect(rows[0]).toHaveTextContent('Passkey')
    expect(rows[1]).toHaveTextContent('Authenticator app')
    expect(rows[2]).toHaveTextContent('Approve on your phone')
    const email = within(rows[3]).getByText(EMAIL_MASK)
    expect(email.tagName).toBe('BDI')
    expect(email).toHaveAttribute('dir', 'ltr')
    expect(email.parentElement?.tagName).toBe('DIV')
    expect(within(rows[4]).getByText(PHONE_MASK)).toHaveAttribute('dir', 'ltr')
  })

  it('offers Remove for email and SMS only: the server cannot turn the others off (PF-15)', async () => {
    mockSecurityCards({ methods: ALL_METHODS })
    await openSecurity()
    await list()
    expect(removeFor('Email code')).toBeInTheDocument()
    expect(removeFor('Text message')).toBeInTheDocument()
    expect(removeFor('Passkey')).toBeNull()
    expect(removeFor('Authenticator app')).toBeNull()
    expect(removeFor('Approve on your phone')).toBeNull()
  })

  it('says none is set up for the nil list the server sends', async () => {
    mockSecurityCards({ methods: null })
    await openSecurity()
    expect(await within(card()).findByText('No methods enrolled yet. Add one below.')).toBeInTheDocument()
  })

  it('shows a failed read with Retry', async () => {
    let fail = true
    mockSecurityCards({
      methods: () => (fail ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json({ methods: ALL_METHODS })),
    })
    await openSecurity()
    const user = userEvent.setup()
    expect(await within(card()).findByText("Couldn't load your verification methods.")).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    fail = false
    await user.click(within(card()).getByRole('button', { name: 'Retry' }))
    expect(await list()).toBeInTheDocument()
  })

  it('names a method it has no words for by its token, left to right, with nothing to remove', async () => {
    mockSecurityCards({ methods: [{ method: 'hardware-otp' as never, strength: 0 }] })
    await openSecurity()
    const row = await screen.findByTestId('mfa-method-hardware-otp')
    expect(row).toHaveTextContent('\u2066hardware-otp\u2069')
    expect(within(row).queryByTestId('status-badge')).toBeNull()
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('keeps the SIM-swap warning and the push note', async () => {
    mockSecurityCards()
    await openSecurity()
    expect(await within(card()).findByText(/vulnerable to SIM-swap and SS7 attacks/)).toBeInTheDocument()
    expect(within(card()).getByText(/Approve sign-in from the SeDoc mobile app/)).toBeInTheDocument()
  })
})

describe('removing a method', () => {
  it('asks first, then removes it, says so once, and hands focus to the next row', async () => {
    const calls = mockSecurityCards({ methods: ALL_METHODS })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    await user.click(removeFor('Email code')!)
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Email code?' })
    expect(dialog).not.toHaveTextContent(/last method/)
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByTestId('mfa-method-email')).toBeNull())
    expect(calls.disabled).toEqual(['email'])
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith('Method removed.', expect.anything())
    expect(removeFor('Text message')).toHaveFocus()
  })

  it('warns when it is the last way to confirm a sign-in; push does not count (ADR 0122)', async () => {
    mockSecurityCards({ methods: [{ method: 'push', strength: 3 }, ALL_METHODS[3]] })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    await user.click(removeFor('Email code')!)
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'If your organization requires two-step verification, removing your last method can stop you signing in.',
    )
  })

  it('does not warn while another method is left', async () => {
    mockSecurityCards({ methods: [ALL_METHODS[3], ALL_METHODS[4]] })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    await user.click(removeFor('Email code')!)
    expect(await screen.findByRole('alertdialog')).not.toHaveTextContent(/last method/)
  })

  it('reports a failure once and keeps the row', async () => {
    mockSecurityCards({ methods: ALL_METHODS, disableMethod: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    await user.click(removeFor('Text message')!)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith("Couldn't remove that method.", expect.anything())
    expect(screen.getByTestId('mfa-method-sms')).toBeInTheDocument()
  })
})

describe('removing a method, the wait', () => {
  it('shows on the row\'s button, which stays enabled', async () => {
    const reply = held()
    mockSecurityCards({ methods: ALL_METHODS, disableMethod: () => reply.reply() })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    const button = removeFor('Email code')!
    await user.click(button)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeEnabled()
    expect(button.querySelector('.animate-spin')).not.toBeNull()
    // The held reply changes nothing on the mock's side, so the reread brings the row back: the toast is the outcome.
    await reply.answer(new HttpResponse(null, { status: 204 }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  })
})

describe('replacing a factor that works (service/mfa_methods.go:228-233)', () => {
  const REPLACE_EMAIL = 'This switches off your current address at once, until you enter the code sent to the new one.'

  it('offers a replacement, with the cost said, when email codes are active', async () => {
    mockSecurityCards({ methods: ALL_METHODS })
    await openSecurity()
    await list()
    const replace = within(card()).getByRole('button', { name: 'Replace email' })
    expect(replace).toHaveAccessibleDescription(REPLACE_EMAIL)
    expect(within(card()).getByRole('button', { name: 'Replace phone' })).toHaveAccessibleDescription(
      'This switches off your current number at once, until you enter the code sent to the new one.',
    )
  })

  it('offers a plain enrolment, with no warning, when there is nothing to replace', async () => {
    mockSecurityCards({ methods: [ALL_METHODS[1]] })
    await openSecurity()
    await list()
    expect(within(card()).getByTestId('mfa-enroll-email')).toHaveTextContent('Enroll email')
    expect(within(card()).queryByText(REPLACE_EMAIL)).toBeNull()
  })

  it('reads the list again once the code is sent, so the card shows the factor as off until it is verified', async () => {
    const calls = mockSecurityCards({ methods: ALL_METHODS })
    await openSecurity()
    const user = userEvent.setup()
    await list()
    const reads = calls.methodReads
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await screen.findByTestId('mfa-verify-code-email')
    await waitFor(() => expect(screen.queryByTestId('mfa-method-email')).toBeNull())
    expect(calls.methodReads).toBeGreaterThan(reads)
    await user.type(screen.getByTestId('mfa-verify-code-email'), '123456')
    await user.click(screen.getByTestId('mfa-verify-email'))
    expect(await screen.findByTestId('mfa-method-email')).toBeInTheDocument()
  })
})

describe('focus through an enrolment', () => {
  it('goes to the code field when the code is sent, and back to the button after it', async () => {
    const calls = mockSecurityCards()
    await openSecurity()
    await within(card()).findByText('No methods enrolled yet. Add one below.')
    const user = userEvent.setup()
    const send = await within(card()).findByTestId('mfa-enroll-email')
    await user.click(send)
    const code = await screen.findByTestId('mfa-verify-code-email')
    expect(code).toHaveFocus()
    expect(code).toHaveAccessibleName('Verification code')
    await user.type(code, '123456')
    await user.click(screen.getByTestId('mfa-verify-email'))
    await waitFor(() => expect(screen.queryByTestId('mfa-verify-code-email')).toBeNull())
    expect(send).toHaveFocus()
    expect(calls.enrolled.map((c) => c.path)).toEqual(['email/enroll', 'email/enroll/verify'])
    expect(toast.success).toHaveBeenLastCalledWith('Email factor activated.', expect.anything())
  })

  it('goes back to the button on Cancel', async () => {
    mockSecurityCards()
    await openSecurity()
    await within(card()).findByText('No methods enrolled yet. Add one below.')
    const user = userEvent.setup()
    await user.type(await within(card()).findByTestId('mfa-sms-phone'), '15550001111')
    const send = screen.getByTestId('mfa-enroll-sms')
    await user.click(send)
    await screen.findByTestId('mfa-verify-code-sms')
    await user.click(within(card()).getByRole('button', { name: 'Cancel' }))
    expect(send).toHaveFocus()
  })

  it('names the address fields', async () => {
    mockSecurityCards()
    await openSecurity()
    expect(await within(card()).findByRole('textbox', { name: 'Email address' })).toHaveAttribute('dir', 'ltr')
    expect(within(card()).getByTestId('mfa-sms-phone')).toHaveAccessibleName('Phone number')
  })
})
