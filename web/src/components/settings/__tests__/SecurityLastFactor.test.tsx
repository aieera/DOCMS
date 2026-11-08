// The last-factor warning across the Security cards (C M-1, M-2). What counts as a way in is what the
// cards can see now: a removal the server confirmed is off the shared methods list at once, not after
// a re-read; a removal still on its way is no way in; and two-step counts only while the store says it
// is on and a read list still has the authenticator app.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnrolledMethod } from '@/api/mfa'

import { ALL_METHODS, TWO_PASSKEYS, mockSecurityCards } from './securityCardsFixtures'
import { held, mockTotpServer, openSecurity, signOutOfStore, twoStepSwitch } from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const [PASSKEY, TOTP, , EMAIL, SMS] = ALL_METHODS
const ONE_PASSKEY = [TWO_PASSKEYS[0]]
const LAST = 'If your organization requires two-step verification, removing your last method can stop you signing in.'
const TURN_OFF_WARNING =
  'If your organization requires two-step verification, turning it off can stop you signing in again. If it does, turn this back on now.'

/**
 * The methods list: the first read answers `first`; every later one waits for `release()`, then answers
 * `later`, each with a response of its own (a held body can't be read twice).
 */
function slowRereads(first: EnrolledMethod[], later: EnrolledMethod[]) {
  let open: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  let reads = 0
  return {
    methods: async () => {
      if (++reads > 1) await gate
      return HttpResponse.json({ methods: reads === 1 ? first : later })
    },
    release: () => act(async () => open()),
  }
}

async function confirmRemove(user: UserEvent, opener: HTMLElement) {
  await user.click(opener)
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
}

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('a removal the server has confirmed', () => {
  it('takes the last passkey off the methods list at once: turning two-step off warns before any re-read', async () => {
    const reads = slowRereads([PASSKEY, TOTP], [TOTP])
    mockTotpServer()
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: reads.methods })
    await openSecurity({ mfa: true })
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-passkey')
    await confirmRemove(user, screen.getByTestId('remove-passkey-cred-1'))
    await waitFor(() => expect(screen.queryByTestId('passkey-row-cred-1')).toBeNull())
    expect(screen.queryByTestId('mfa-method-passkey')).toBeNull()
    await user.click(twoStepSwitch())
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(TURN_OFF_WARNING)
    await reads.release()
  })

  it('takes the authenticator app off the list when two-step goes off, before any re-read', async () => {
    const reads = slowRereads([PASSKEY, TOTP], [PASSKEY])
    mockTotpServer()
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: reads.methods })
    await openSecurity({ mfa: true })
    await screen.findByTestId('mfa-method-totp')
    const user = userEvent.setup()
    await user.click(twoStepSwitch())
    await screen.findByRole('alertdialog')
    await user.type(screen.getByLabelText(/Authenticator code/), '123456')
    await user.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.queryByTestId('mfa-method-totp')).toBeNull()
    await user.click(screen.getByTestId('remove-passkey-cred-1'))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(LAST)
    await reads.release()
  })
})

describe('the store against the list', () => {
  it('warns on the last passkey when the store says two-step is on but the list has no authenticator app', async () => {
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: [PASSKEY] })
    await openSecurity({ mfa: true })
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-passkey')
    await user.click(screen.getByTestId('remove-passkey-cred-1'))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(LAST)
  })

  it('does not warn while the store and the list agree that two-step is on', async () => {
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: [PASSKEY, TOTP] })
    await openSecurity({ mfa: true })
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-totp')
    await user.click(screen.getByTestId('remove-passkey-cred-1'))
    expect(await screen.findByRole('alertdialog')).not.toHaveTextContent(LAST)
  })
})

describe('a removal still on its way', () => {
  it('leaves the other passkey as the last one', async () => {
    const first = held()
    mockSecurityCards({
      passkeys: TWO_PASSKEYS,
      methods: [PASSKEY],
      deletePasskey: (id) => (id === 'cred-1' ? first.reply() : new HttpResponse(null, { status: 204 })),
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-passkey')
    await confirmRemove(user, screen.getByTestId('remove-passkey-cred-1'))
    await user.click(screen.getByTestId('remove-passkey-cred-2'))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(LAST)
    await first.answer(new HttpResponse(null, { status: 204 }))
  })

  it('leaves Text message as the last method while Email code goes', async () => {
    const email = held()
    mockSecurityCards({
      methods: [EMAIL, SMS],
      disableMethod: (m) => (m === 'email' ? email.reply() : new HttpResponse(null, { status: 204 })),
    })
    await openSecurity()
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-email')
    await confirmRemove(user, screen.getByRole('button', { name: 'Remove Email code' }))
    await user.click(screen.getByRole('button', { name: 'Remove Text message' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(LAST)
    await email.answer(new HttpResponse(null, { status: 204 }))
  })

  it('counts the last passkey on its way out when two-step is being turned off', async () => {
    const removal = held()
    mockTotpServer()
    mockSecurityCards({ passkeys: ONE_PASSKEY, methods: [PASSKEY, TOTP], deletePasskey: () => removal.reply() })
    await openSecurity({ mfa: true })
    const user = userEvent.setup()
    await screen.findByTestId('mfa-method-passkey')
    await confirmRemove(user, screen.getByTestId('remove-passkey-cred-1'))
    await user.click(twoStepSwitch())
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(TURN_OFF_WARNING)
    await removal.answer(new HttpResponse(null, { status: 204 }))
  })
})
