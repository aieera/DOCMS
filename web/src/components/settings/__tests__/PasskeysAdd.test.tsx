// Adding a passkey: begin → the browser's ceremony → finish, as api/webauthn.ts runs it against
// handler/webauthn.go:41-117. What the old page did that no test named is pinned here (PF-29): the
// empty-name guard, the 501 sentence, and a quiet cancel when the user dismisses the browser's prompt.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { REGISTRATION_BEGIN, TWO_PASSKEYS, ZERO_TIME, cardBody, mockSecurityCards } from './securityCardsFixtures'
import { fakeAttestation, restoreWebAuthn, withWebAuthn } from './webauthnBrowser'
import { openSecurity, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const dialog = () => screen.findByTestId('add-passkey-dialog')
const nameField = () => screen.getByTestId('passkey-name')
const confirm = () => screen.getByTestId('passkey-confirm')

async function openAdd(first = true) {
  const user = userEvent.setup()
  await user.click(await screen.findByTestId(first ? 'add-first-passkey' : 'add-passkey'))
  await dialog()
  return user
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  signOutOfStore()
  restoreWebAuthn()
})

describe('adding a passkey', () => {
  it('runs the ceremony with the name, adds the row and hands focus to the header button', async () => {
    const browser = withWebAuthn()
    const calls = mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    expect(nameField()).toHaveFocus()
    expect(nameField()).toHaveAccessibleName('Friendly name')
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    expect(await screen.findByTestId('passkey-row-cred-new')).toHaveTextContent('Work laptop')
    expect(browser.create).toHaveBeenCalledTimes(1)
    expect(calls.finish).toEqual([
      expect.objectContaining({ session_token: REGISTRATION_BEGIN.session_token, friendly_name: 'Work laptop' }),
    ])
    expect(calls.finish[0].attestation_response).toMatchObject({ id: 'AQID', type: 'public-key' })
    await waitFor(() => expect(screen.queryByTestId('add-passkey-dialog')).toBeNull())
    expect(toast.success).toHaveBeenCalledWith('Passkey added', expect.anything())
    // The empty state's button went with the empty state.
    await waitFor(() => expect(screen.getByTestId('add-passkey')).toHaveFocus())
  })

  it('never trusts the zero created_at of the 201: the new row reads "added just now", even if the reread fails', async () => {
    withWebAuthn()
    let added = false
    mockSecurityCards({
      passkeys: () => (added ? HttpResponse.json(cardBody.internal, { status: 500 }) : HttpResponse.json([])),
      finish: (body) => {
        added = true
        return HttpResponse.json(
          { ...TWO_PASSKEYS[0], credential_id: 'cred-new', name: body.friendly_name, created_at: ZERO_TIME, last_used_at: undefined },
          { status: 201 },
        )
      },
    })
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    const row = await screen.findByTestId('passkey-row-cred-new')
    expect(row).toHaveTextContent(/added just now · never used/)
    expect(row).not.toHaveTextContent('—')
  })

  it('sends a name that is only spaces nowhere: Continue waits for a real one', async () => {
    const browser = withWebAuthn()
    const calls = mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    expect(confirm()).toBeDisabled()
    await user.type(nameField(), '   ')
    expect(confirm()).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(browser.create).not.toHaveBeenCalled()
    expect(calls.finish).toEqual([])
  })

  it('sends the name trimmed, and gives a name typed in Arabic its own direction', async () => {
    withWebAuthn()
    const calls = mockSecurityCards({ passkeys: TWO_PASSKEYS })
    await openSecurity()
    const user = await openAdd(false)
    expect(nameField()).not.toHaveAttribute('dir')
    await user.type(nameField(), '  حاسوب العمل ')
    expect(nameField()).toHaveAttribute('dir', 'auto')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(calls.finish).toHaveLength(1))
    expect(calls.finish[0].friendly_name).toBe('حاسوب العمل')
  })

  it('stays quiet when the user dismisses the browser prompt, and keeps the name for another try', async () => {
    withWebAuthn(async () => {
      throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')
    })
    const calls = mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    await waitFor(() => expect(confirm()).not.toHaveAttribute('aria-busy'))
    expect(toast.error).not.toHaveBeenCalled()
    expect(within(await dialog()).queryByRole('alert')).toBeNull()
    expect(nameField()).toHaveValue('Work laptop')
    expect(calls.finish).toEqual([])
  })

  it('treats a prompt that hands back nothing as a cancel too', async () => {
    withWebAuthn(async () => null)
    mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    await waitFor(() => expect(confirm()).not.toHaveAttribute('aria-busy'))
    expect(within(await dialog()).queryByRole('alert')).toBeNull()
  })

  it('says this device already has one when the authenticator refuses a second', async () => {
    withWebAuthn(async () => {
      throw new DOMException('The authenticator was previously registered.', 'InvalidStateError')
    })
    mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    expect(await within(await dialog()).findByRole('alert')).toHaveTextContent(
      'This device already has a passkey for your account.',
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says passkeys are off on a 501, inline and once', async () => {
    const browser = withWebAuthn()
    mockSecurityCards({ begin: () => HttpResponse.json(cardBody.passkeyNotConfigured, { status: 501 }) })
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    expect(await within(await dialog()).findByRole('alert')).toHaveTextContent("Passkeys aren't turned on for this SeDoc.")
    expect(toast.error).not.toHaveBeenCalled()
    expect(browser.create).not.toHaveBeenCalled()
  })

  // The browser made the credential before finish failed: it may sit on the device, signing in nowhere (C M-4).
  it('reports a failed finish inline, once, and says the device may have kept a passkey', async () => {
    withWebAuthn(async () => fakeAttestation())
    mockSecurityCards({ finish: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    const alert = await within(await dialog()).findByRole('alert')
    expect(alert).toHaveTextContent("Couldn't add the passkey. Your device may have kept one anyway")
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says only that it failed when begin fails: no ceremony ran, so the device has nothing', async () => {
    const browser = withWebAuthn()
    mockSecurityCards({ begin: () => HttpResponse.json(cardBody.internal, { status: 500 }) })
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    expect(await within(await dialog()).findByRole('alert')).toHaveTextContent(/^Couldn't add the passkey\.$/)
    expect(browser.create).not.toHaveBeenCalled()
  })

  it('stays open on Escape and Cancel while the ceremony runs, so its failure has somewhere to show', async () => {
    let fail: () => void = () => {}
    withWebAuthn(() => new Promise((_resolve, reject) => { fail = () => reject(new DOMException('x', 'UnknownError')) }))
    mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(confirm())
    await waitFor(() => expect(confirm()).toHaveAttribute('aria-busy', 'true'))
    await user.keyboard('{Escape}')
    await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('add-passkey-dialog')).toBeInTheDocument()
    fail()
    expect(await within(await dialog()).findByRole('alert')).toHaveTextContent("Couldn't add the passkey.")
  })

  it('keeps Continue enabled while the ceremony runs, and starts it once for a double click', async () => {
    let finish: () => void = () => {}
    const browser = withWebAuthn(
      () => new Promise((resolve) => { finish = () => resolve(fakeAttestation()) }),
    )
    mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.dblClick(confirm())
    await waitFor(() => expect(confirm()).toHaveAttribute('aria-busy', 'true'))
    expect(confirm()).toBeEnabled()
    finish()
    expect(await screen.findByTestId('passkey-row-cred-new')).toBeInTheDocument()
    expect(browser.create).toHaveBeenCalledTimes(1)
  })

  it('throws away the name on Cancel', async () => {
    withWebAuthn()
    mockSecurityCards()
    await openSecurity()
    const user = await openAdd()
    await user.type(nameField(), 'Work laptop')
    await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('add-passkey-dialog')).toBeNull())
    await openAdd()
    expect(nameField()).toHaveValue('')
  })
})
