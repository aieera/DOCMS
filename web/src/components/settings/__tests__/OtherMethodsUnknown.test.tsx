// What the enrol rows and the last-factor warnings do when the card can't know which factors are live.
// The server demotes an active factor to `pending` before it sends a code (service/mfa_methods.go:227-238,
// :287-299), so a plain "Enroll" over an unread list, or a list shown as fresh after a failed read, can
// switch off a factor that works, and hide the warning that removing the last passkey locks the user out.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ALL_METHODS, TWO_PASSKEYS, cardBody, mockSecurityCards } from './securityCardsFixtures'
import { held, openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const card = () => screen.getByTestId('other-methods-card')
const PASSKEY = { method: 'passkey' as const, strength: 5 }
const [, , , EMAIL, SMS] = ALL_METHODS
const ONE_PASSKEY = [TWO_PASSKEYS[0]]
const LAST =
  'If your organization requires two-step verification, removing your last method can stop you signing in.'
const UNKNOWN_EMAIL =
  "Your methods couldn't be checked. If email codes are already on, this switches them off at once, until you enter the code sent to the new address."
const PREVIOUS_OFF = 'Your previous address stays off until a code sent to the new one is entered.'
const STALE = "Couldn't refresh this list, so it may be out of date."

async function removeOnlyPasskey(user: UserEvent) {
  await user.click(await screen.findByTestId('remove-passkey-cred-1'))
  return screen.findByRole('alertdialog')
}

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('a methods list the card has not read', () => {
  it('holds Send until the first read answers, then names what it does', async () => {
    const reply = held()
    mockSecurityCards({ methods: () => reply.reply() })
    await openSecurity()
    const send = await within(card()).findByTestId('mfa-enroll-email')
    expect(send).toBeDisabled()
    await reply.answer(HttpResponse.json({ methods: [EMAIL] }))
    await waitFor(() => expect(send).toBeEnabled())
    expect(send).toHaveTextContent('Replace email')
  })

  it('says what Send may cost when the read failed', async () => {
    mockSecurityCards({ methods: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    await within(card()).findByText("Couldn't load your verification methods.")
    const send = within(card()).getByTestId('mfa-enroll-email')
    expect(send).toHaveTextContent('Enroll email')
    expect(send).toHaveAccessibleDescription(UNKNOWN_EMAIL)
  })
})

describe('a send that fails after the server wrote the row', () => {
  it('reads the list again: the factor is pending, not live, and the last passkey warns', async () => {
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: [PASSKEY, EMAIL], enrollFailsAfterWrite: true })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await waitFor(() => expect(screen.queryByTestId('mfa-method-email')).toBeNull())
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(await removeOnlyPasskey(user)).toHaveTextContent(LAST)
  })

  it('does not read again for a 409, which comes before any write', async () => {
    const calls = mockSecurityCards({
      methods: [PASSKEY, EMAIL],
      enroll: () => HttpResponse.json(cardBody.methodUnavailable, { status: 409 }),
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    const reads = calls.methodReads
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(calls.methodReads).toBe(reads)
    expect(screen.getByTestId('mfa-method-email')).toBeInTheDocument()
  })
})

describe('a replacement sent, then a re-read that fails', () => {
  it('drops the factor at once, says the list may be out of date, and warns on the last passkey', async () => {
    let sent = false
    mockSecurityCards({
      passkeys: ONE_PASSKEY,
      // SMS is still listed: only the failed read (unknown) can make the last-passkey dialog warn.
      methods: () =>
        sent ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json({ methods: [PASSKEY, EMAIL, SMS] }),
      enroll: () => {
        sent = true
        return new HttpResponse(null, { status: 204 })
      },
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await screen.findByTestId('mfa-verify-code-email')
    expect(screen.queryByTestId('mfa-method-email')).toBeNull()
    expect(await within(card()).findByText(STALE)).toBeInTheDocument()
    expect(screen.getByTestId('mfa-method-sms')).toBeInTheDocument()
    expect(await removeOnlyPasskey(user)).toHaveTextContent(LAST)
  })

  it('keeps saying the previous address is off, after Cancel too', async () => {
    mockSecurityCards({ methods: [PASSKEY, EMAIL] })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await screen.findByTestId('mfa-verify-code-email')
    await waitFor(() => expect(screen.queryByTestId('mfa-method-email')).toBeNull())
    expect(within(card()).getByText(PREVIOUS_OFF)).toBeInTheDocument()
    await user.click(within(card()).getByRole('button', { name: 'Cancel' }))
    expect(within(card()).getByText(PREVIOUS_OFF)).toBeInTheDocument()
    expect(within(card()).getByTestId('mfa-enroll-email')).toHaveTextContent('Enroll email')
  })

  it('stops saying it once the new address is verified', async () => {
    mockSecurityCards({ methods: [PASSKEY, EMAIL] })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await user.type(await screen.findByTestId('mfa-verify-code-email'), '123456')
    await user.click(screen.getByTestId('mfa-verify-email'))
    expect(await screen.findByTestId('mfa-method-email')).toBeInTheDocument()
    expect(within(card()).queryByText(PREVIOUS_OFF)).toBeNull()
  })
})

// Lifted from the T15 re-review's probes (zzProbe2): the two cases its fix round settled.
describe('the methods card after a failed re-read', () => {
  it('warns on removing Text message although email is still listed: the list may be out of date', async () => {
    let fail = false
    mockSecurityCards({
      methods: () => (fail ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json({ methods: [EMAIL, SMS] })),
      enroll: () => {
        fail = true
        return HttpResponse.json(cardBody.internal, { status: 500 })
      },
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    // Inside a live region that was there before the line came (C M-9).
    expect((await within(card()).findByText(STALE)).closest('[aria-live="polite"]')).not.toBeNull()
    expect(screen.getByTestId('mfa-method-email')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove Text message' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(LAST)
  })
})

describe('the previous-address line after a verified replacement', () => {
  it('does not come back when the verified email is later removed on purpose', async () => {
    mockSecurityCards({ methods: [PASSKEY, EMAIL] })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await user.type(await screen.findByTestId('mfa-verify-code-email'), '123456')
    await user.click(screen.getByTestId('mfa-verify-email'))
    expect(await screen.findByTestId('mfa-method-email')).toBeInTheDocument()
    expect(within(card()).queryByText(PREVIOUS_OFF)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Remove Email code' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByTestId('mfa-method-email')).toBeNull())
    expect(within(card()).queryByText(PREVIOUS_OFF)).toBeNull()
  })
})

// C M-3: the server writes the pending row before it sends, so a send that fails after the write has
// switched the old address off all the same, and the card says so.
describe('a send that fails after the write, over an active factor', () => {
  it('says the previous address is off', async () => {
    mockSecurityCards({ methods: [PASSKEY, EMAIL], enrollFailsAfterWrite: true })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(await within(card()).findByText(PREVIOUS_OFF)).toBeInTheDocument()
  })

  it('says nothing of the kind when the server refused before the write (409)', async () => {
    mockSecurityCards({
      methods: [PASSKEY, EMAIL],
      enroll: () => HttpResponse.json(cardBody.methodUnavailable, { status: 409 }),
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await user.click(within(card()).getByRole('button', { name: 'Replace email' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(within(card()).queryByText(PREVIOUS_OFF)).toBeNull()
  })
})
