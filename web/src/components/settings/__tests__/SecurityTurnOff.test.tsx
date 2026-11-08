// Turning two-step off (DEF-06). Both proofs, the warning for a user with no other way in, and a
// store that was stale.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { authBody } from '@/test/authFixtures'

import {
  codeField, held, mfaInStore, mockTotpServer, openSecurity, settle, signOutOfStore, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const WARNING =
  'If your organization requires two-step verification, turning it off can stop you signing in again. If it does, turn this back on now.'

const alertDialog = () => screen.findByRole('alertdialog', { name: 'Turn off two-step verification?' })
const turnOff = () => screen.getByRole('button', { name: 'Turn off' })
const useRecovery = () => screen.getByRole('button', { name: 'Use a recovery code instead' })

async function open(calls = mockTotpServer()) {
  const user = userEvent.setup()
  await openSecurity({ mfa: true })
  await user.click(twoStepSwitch())
  const dialog = await alertDialog()
  return { user, calls, dialog }
}

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('turning two-step off', () => {
  it('asks for a code, sends it, and turns the switch off', async () => {
    const { user, calls } = await open()
    expect(calls.disable).toEqual([])
    expect(turnOff()).toBeDisabled()
    await user.type(codeField(), '123 456')
    await user.click(turnOff())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.disable).toEqual([{ totp_code: '123456' }])
    expect(mfaInStore()).toBe(false)
    expect(twoStepSwitch()).not.toBeChecked()
    await waitFor(() => expect(twoStepSwitch()).toHaveFocus())
  })

  it('takes a recovery code instead, normalised, and sends only that key', async () => {
    const { user, calls } = await open()
    await user.type(codeField(), '12')
    await user.click(useRecovery())
    const field = screen.getByLabelText('Recovery code')
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    expect(field).toHaveAttribute('dir', 'ltr')
    await user.type(field, 'abcd-efgh')
    await user.click(turnOff())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.disable).toEqual([{ recovery_code: 'ABCDEFGH' }])
    expect(mfaInStore()).toBe(false)
  })

  it('goes back from the recovery code to the app code', async () => {
    const { user } = await open()
    await user.click(useRecovery())
    await user.click(screen.getByRole('button', { name: 'Use an authenticator code instead' }))
    expect(codeField()).toHaveFocus()
  })

  it('keeps the dialog and calls nothing on Cancel', async () => {
    const { user, calls } = await open()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls.disable).toEqual([])
    expect(twoStepSwitch()).toBeChecked()
  })
})

describe('the warning for a user with no other method', () => {
  it('shows for totp alone', async () => {
    const { dialog } = await open()
    expect(await within(dialog).findByText(WARNING)).toBeInTheDocument()
  })

  it('shows for no methods, which the server sends as null: a tenant policy can filter totp out', async () => {
    const { dialog } = await open(mockTotpServer({ methods: () => HttpResponse.json({ methods: null }) }))
    expect(await within(dialog).findByText(WARNING)).toBeInTheDocument()
  })

  it('does not count push: it cannot finish a sign-in (ADR 0122)', async () => {
    const methods = [{ method: 'totp', strength: 4 }, { method: 'push', strength: 3 }]
    const { dialog } = await open(mockTotpServer({ methods: () => HttpResponse.json({ methods }) }))
    expect(await within(dialog).findByText(WARNING)).toBeInTheDocument()
  })

  it('counts a passkey', async () => {
    const methods = [{ method: 'passkey', strength: 5 }, { method: 'totp', strength: 4 }]
    const { dialog } = await open(mockTotpServer({ methods: () => HttpResponse.json({ methods }) }))
    await settle()
    expect(within(dialog).queryByText(WARNING)).toBeNull()
  })

  it('arrives in a live region mounted before it, and the field carries it too', async () => {
    const { reply, answer } = held()
    const { dialog } = await open(mockTotpServer({ methods: reply }))
    const region = within(dialog).getByRole('status')
    expect(region).toBeEmptyDOMElement()
    await answer(HttpResponse.json({ methods: [{ method: 'totp', strength: 4 }] }))
    await within(region).findByText(WARNING)
    expect(within(dialog).getByRole('status')).toBe(region)
    expect(codeField()).toHaveAccessibleDescription(WARNING)
  })

  it('keeps Turn off disabled until the list is in, so the warning comes first', async () => {
    const { reply, answer } = held()
    const { user } = await open(mockTotpServer({ methods: reply }))
    await user.type(codeField(), '123456')
    expect(turnOff()).toBeDisabled()
    await answer(HttpResponse.json({ methods: [{ method: 'email', strength: 2 }] }))
    await waitFor(() => expect(turnOff()).toBeEnabled())
  })

  it('does not show when another method exists', async () => {
    const methods = [{ method: 'totp', strength: 4 }, { method: 'email', strength: 2, destination: 'a***@x.test' }]
    const { dialog } = await open(mockTotpServer({ methods: () => HttpResponse.json({ methods }) }))
    await settle()
    expect(within(dialog).queryByText(WARNING)).toBeNull()
  })

  it('shows when the list cannot be read: better one warning too many than a lockout', async () => {
    const { dialog } = await open(
      mockTotpServer({ methods: () => HttpResponse.json(authBody.internal, { status: 500 }) }),
    )
    expect(await within(dialog).findByText(WARNING)).toBeInTheDocument()
    await waitFor(() => expect(turnOff()).toBeDisabled())
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('a refused turn-off', () => {
  it('shows a wrong app code inline and stays on', async () => {
    const { user } = await open()
    await user.type(codeField(), '000000')
    await user.click(turnOff())
    // Refused like a wrong one, a replay reads the same: the code that just signed the user in.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That code didn't work. Each code works once, so if you've just used it, wait for the next one and try again.",
    )
    expect(codeField()).toHaveAttribute('aria-invalid', 'true')
    expect(codeField()).toHaveFocus()
    expect(mfaInStore()).toBe(true)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('names the recovery code when that is what was refused', async () => {
    const { user } = await open()
    await user.click(useRecovery())
    await user.type(screen.getByLabelText('Recovery code'), 'WRONGCOD')
    await user.click(turnOff())
    expect(await screen.findByRole('alert')).toHaveTextContent("That recovery code didn't work.")
  })

  it('says to wait on a 429, whose body is text', async () => {
    const { user } = await open(
      mockTotpServer({ disable: () => new HttpResponse(authBody.ipLimited, { status: 429 }) }),
    )
    await user.type(codeField(), '123456')
    await user.click(turnOff())
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries.')
  })

  it('reads a 409 as a stale store: the switch goes off, with one message (PF-2)', async () => {
    const { user } = await open(
      mockTotpServer({ disable: () => HttpResponse.json(authBody.mfaNotEnabled, { status: 409 }) }),
    )
    await user.type(codeField(), '123456')
    await user.click(turnOff())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(mfaInStore()).toBe(false)
    expect(toast.info).toHaveBeenCalledWith('Two-step verification was already off.', expect.anything())
    expect(toast.error).not.toHaveBeenCalled()
  })
})
