// The Passkeys card, moved from /settings/security: the real section and frame against the WebAuthn
// routes as handler/webauthn.go answers them, and the browser's ceremony faked at the one call it
// makes (`navigator.credentials.create`). Everything "moved" means is pinned here (PF-29).
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ALL_METHODS, TWO_PASSKEYS, cardBody, mockSecurityCards } from './securityCardsFixtures'
import { restoreWebAuthn, withWebAuthn, withoutWebAuthn } from './webauthnBrowser'
import { held, openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const card = () => screen.getByRole('heading', { level: 2, name: 'Passkeys' }).closest('[data-testid="passkeys-card"]') as HTMLElement
const removeButton = (id: string) => screen.findByTestId(`remove-passkey-${id}`)

beforeEach(() => {
  vi.clearAllMocks()
  withWebAuthn()
})
afterEach(() => {
  signOutOfStore()
  restoreWebAuthn()
})

describe('the list', () => {
  it('keeps every id, names each key in its own direction, and says how it connects and when it was used', async () => {
    mockSecurityCards({ passkeys: TWO_PASSKEYS })
    await openSecurity()
    const list = await screen.findByTestId('passkey-list')
    const laptop = within(list).getByTestId('passkey-row-cred-1')
    expect(within(laptop).getByText('Work laptop')).toHaveAttribute('dir', 'auto')
    expect(laptop).toHaveTextContent('Synced')
    expect(laptop).toHaveTextContent(/Built in · added .+ · last used 2 days ago/)
    const yubikey = within(list).getByTestId('passkey-row-cred-2')
    expect(yubikey).not.toHaveTextContent('Synced')
    expect(yubikey).toHaveTextContent(/USB, NFC · added .+ · never used/)
    expect(screen.getByTestId('remove-passkey-cred-1')).toBeInTheDocument()
    expect(screen.getByTestId('add-passkey')).toHaveTextContent('Add passkey')
  })

  it('says "unknown connection" for a key that reported none, and keeps a token it does not know', async () => {
    mockSecurityCards({
      passkeys: [
        { ...TWO_PASSKEYS[0], transports: [] },
        { ...TWO_PASSKEYS[1], transports: ['cable'] },
      ],
    })
    await openSecurity()
    expect(await screen.findByTestId('passkey-row-cred-1')).toHaveTextContent(/^Work laptopSyncedUnknown connection · /)
    expect(screen.getByTestId('passkey-row-cred-2')).toHaveTextContent(/\u2066cable\u2069 · added/)
  })

  it('offers the first passkey from the empty state', async () => {
    mockSecurityCards()
    await openSecurity()
    expect(await screen.findByTestId('add-first-passkey')).toHaveTextContent('Add your first passkey')
    expect(screen.queryByTestId('add-passkey')).toBeNull()
  })

  it('shows a failed read with Retry, not an empty list', async () => {
    let fail = true
    mockSecurityCards({
      passkeys: () => (fail ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json(TWO_PASSKEYS)),
    })
    await openSecurity()
    const user = userEvent.setup()
    expect(await screen.findByText("Couldn't load your passkeys.")).toBeInTheDocument()
    expect(screen.queryByTestId('add-first-passkey')).toBeNull()
    expect(toast.error).not.toHaveBeenCalled()
    fail = false
    await user.click(within(card()).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('passkey-list')).toBeInTheDocument()
  })
})

describe('removing a passkey', () => {
  it('asks through ConfirmDialog, never window.confirm, then deletes that credential', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const calls = mockSecurityCards({ passkeys: TWO_PASSKEYS })
    await openSecurity()
    const user = userEvent.setup()
    const remove = await removeButton('cred-1')
    expect(remove).toHaveAccessibleName(/^Remove passkey ⁨Work laptop⁩$/)
    await user.click(remove)
    const dialog = await screen.findByRole('alertdialog', { name: /Remove ⁨Work laptop⁩\?/ })
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByTestId('passkey-row-cred-1')).toBeNull())
    expect(calls.deletedPasskeys).toEqual(['cred-1'])
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith('Passkey removed', expect.anything())
    // The next row's button takes the focus the removed row held.
    expect(await removeButton('cred-2')).toHaveFocus()
    confirmSpy.mockRestore()
  })

  it('removes nothing on Cancel', async () => {
    const calls = mockSecurityCards({ passkeys: TWO_PASSKEYS })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(await removeButton('cred-1'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.deletedPasskeys).toEqual([])
    await waitFor(() => expect(screen.getByTestId('remove-passkey-cred-1')).toHaveFocus())
  })

  it('reads a 404 as already gone: the row goes, with no error', async () => {
    // Another tab removed it first: the server no longer has it, and says 404.
    let gone = false
    mockSecurityCards({
      passkeys: () => HttpResponse.json(gone ? [] : [TWO_PASSKEYS[0]]),
      deletePasskey: () => {
        gone = true
        return HttpResponse.json(cardBody.notFound, { status: 404 })
      },
    })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(await removeButton('cred-1'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByTestId('passkey-row-cred-1')).toBeNull())
    expect(toast.error).not.toHaveBeenCalled()
    // The last row went: the card's heading has the focus.
    await waitFor(() => expect(within(card()).getByRole('heading', { level: 2 })).toHaveFocus())
  })

  it('reports another failure once and keeps the row', async () => {
    mockSecurityCards({ passkeys: TWO_PASSKEYS, deletePasskey: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(await removeButton('cred-1'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith("Couldn't remove the passkey.", expect.anything())
    expect(screen.getByTestId('passkey-row-cred-1')).toBeInTheDocument()
  })
})

describe('removing a passkey, more', () => {
  it('shows the wait on the row\'s button, which stays enabled', async () => {
    const reply = held()
    mockSecurityCards({ passkeys: TWO_PASSKEYS, deletePasskey: () => reply.reply() })
    await openSecurity()
    const user = userEvent.setup()
    const button = await removeButton('cred-1')
    await user.click(button)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeEnabled()
    expect(button.querySelector('.animate-spin')).not.toBeNull()
    // The held reply changes nothing on the mock's side, so the reread brings the row back: the toast is the outcome.
    await reply.answer(new HttpResponse(null, { status: 204 }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  })

  it('reads a 404 without the service\'s NOT_FOUND (a gateway with no route) as a failure', async () => {
    mockSecurityCards({
      passkeys: TWO_PASSKEYS,
      deletePasskey: () => HttpResponse.json({ message: 'no Route matched with those values' }, { status: 404 }),
    })
    await openSecurity()
    const user = userEvent.setup()
    await user.click(await removeButton('cred-1'))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByTestId('passkey-row-cred-1')).toBeInTheDocument()
  })
})

describe('the last way to confirm a sign-in (login.go:157-166)', () => {
  const WARNING =
    'If your organization requires two-step verification, removing your last method can stop you signing in.'
  const ONE = [TWO_PASSKEYS[0]]
  const PASSKEY = { method: 'passkey' as const, strength: 5 }

  async function openRemove(mfa = false) {
    await openSecurity({ mfa })
    await screen.findByTestId('mfa-method-list')
    const user = userEvent.setup()
    await user.click(await removeButton('cred-1'))
    return screen.findByRole('alertdialog')
  }

  it('warns for the only passkey when two-step is off and push is all that is left', async () => {
    mockSecurityCards({ passkeys: ONE, methods: [PASSKEY, ALL_METHODS[2]] })
    expect(await openRemove()).toHaveTextContent(WARNING)
  })

  it('does not warn while another passkey is left', async () => {
    mockSecurityCards({ passkeys: TWO_PASSKEYS, methods: [PASSKEY] })
    expect(await openRemove()).not.toHaveTextContent(WARNING)
  })

  it('does not warn while an email or SMS factor is left', async () => {
    mockSecurityCards({ passkeys: ONE, methods: [PASSKEY, ALL_METHODS[3]] })
    expect(await openRemove()).not.toHaveTextContent(WARNING)
  })

  // The store is read once per page; a list without totp may mean it went off in another tab. A policy
  // that hides totp gets a warning too many, which beats a lockout (C M-1).
  it('warns while the store says two-step is on but the list has no authenticator app', async () => {
    mockSecurityCards({ passkeys: ONE, methods: [PASSKEY] })
    expect(await openRemove(true)).toHaveTextContent(WARNING)
  })

  it('does not warn while two-step is on and the list agrees', async () => {
    mockSecurityCards({ passkeys: ONE, methods: [PASSKEY, ALL_METHODS[1]] })
    expect(await openRemove(true)).not.toHaveTextContent(WARNING)
  })
})

describe('the browser', () => {
  it('names an insecure origin as the reason, and keeps the buttons off', async () => {
    // jsdom has no isSecureContext: plain HTTP on a LAN address is false.
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false })
    try {
      mockSecurityCards()
      await openSecurity()
      expect(await screen.findByTestId('passkey-insecure-context')).toHaveTextContent('Passkeys need a secure connection')
      expect(await screen.findByTestId('add-first-passkey')).toBeDisabled()
    } finally {
      Reflect.deleteProperty(window, 'isSecureContext')
    }
  })

  it('says when the browser has no passkeys at all', async () => {
    withoutWebAuthn()
    mockSecurityCards({ passkeys: TWO_PASSKEYS })
    await openSecurity()
    expect(await screen.findByTestId('passkey-unsupported-browser')).toBeInTheDocument()
    expect(screen.getByTestId('add-passkey')).toBeDisabled()
  })
})
