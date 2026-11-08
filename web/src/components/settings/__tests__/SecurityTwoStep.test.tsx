// The two-step switch and set-up. The dialog is the one place a user can lock themselves out, so the
// tests run the real section, frame and router against the handler's real answers.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '@/lib/clipboard'
import { authBody } from '@/test/authFixtures'

import {
  CODES, QR_URI, SECRET, SETUP_REPLY, codeField, finishButton, held, mfaInStore, mockTotpServer, openSecurity, reachSetup,
  reachSetupCodes, savedBox, settle, signOutOfStore, turnOnButton, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => {}) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const setupDialog = () => screen.findByRole('dialog', { name: 'Set up two-step verification' })

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('the Security card', () => {
  it('names the switch, describes it, and shows the store', async () => {
    mockTotpServer()
    await openSecurity({ mfa: true })
    const toggle = twoStepSwitch()
    expect(toggle).toBeChecked()
    expect(toggle).toHaveAccessibleDescription('Ask for a code from an authenticator app when you sign in')
    const state = screen.getByText('On')
    expect(state).toHaveAttribute('aria-hidden', 'true')
    expect(document.getElementById('two-step')).toHaveClass('items-center')
  })

  it('shows off as off', async () => {
    mockTotpServer()
    await openSecurity({ mfa: false })
    expect(twoStepSwitch()).not.toBeChecked()
    expect(screen.getByText('Off')).toBeInTheDocument()
  })

  it('draws the card heading and leaves the Password row out while its capability is off', async () => {
    mockTotpServer()
    await openSecurity()
    expect(screen.getByRole('heading', { level: 2, name: 'Security' })).toBeInTheDocument()
    expect(screen.getByText('Keep your account safe')).toBeInTheDocument()
    expect(screen.queryByText("Use one you don't use anywhere else")).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull()
  })
})

describe('turning two-step on', () => {
  it('asks the server once and shows the QR code on its white tile', async () => {
    const user = userEvent.setup()
    const calls = mockTotpServer()
    await openSecurity()
    const dialog = await reachSetup(user)
    const qr = await within(dialog).findByRole('img', { name: 'QR code to add SeDoc to your authenticator app' })
    expect(qr).toHaveAttribute('src', 'data:image/png;base64,x')
    expect(qr).toHaveAttribute('width', '192')
    expect(qr.parentElement).toHaveClass('bg-white', 'p-2', 'rounded-[8px]')
    // Four modules of white around the code: the quiet zone a scanner needs, dark mode included.
    expect(QRCode.toDataURL).toHaveBeenCalledWith(QR_URI, { width: 192, margin: 4 })
    expect(calls.setup).toBe(1)
  })

  it('never asks twice from a double click: each call replaces the pending secret (PF-27)', async () => {
    const calls = mockTotpServer()
    await openSecurity()
    const toggle = twoStepSwitch()
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    await setupDialog()
    expect(calls.setup).toBe(1)
  })

  it('shows the secret in groups of four, left to right, and copies it raw', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    const dialog = await reachSetup(user)
    expect(within(dialog).getByText('ABCD EFGH IJKL')).toHaveAttribute('dir', 'ltr')
    await user.click(within(dialog).getByRole('button', { name: 'Copy' }))
    expect(copyText).toHaveBeenCalledWith(SECRET)
    expect(toast.success).toHaveBeenCalledWith('Copied to clipboard', expect.anything())
  })

  it('links an otpauth URI to the app, and nothing else', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    const link = within(await reachSetup(user)).getByRole('link', { name: 'Open in authenticator app' })
    expect(link).toHaveAttribute('href', QR_URI)
  })

  it('renders no link for a URI that is not otpauth', async () => {
    const user = userEvent.setup()
    mockTotpServer({ setup: () => HttpResponse.json({ ...SETUP_REPLY, qr_code_uri: 'javascript:x' }) })
    await openSecurity()
    const dialog = await reachSetup(user)
    expect(within(dialog).queryByRole('link')).toBeNull()
  })

  it('keeps Turn on off until six digits, and sends what the strict handler decodes', async () => {
    const user = userEvent.setup()
    const calls = mockTotpServer()
    await openSecurity()
    await reachSetup(user)
    expect(turnOnButton()).toBeDisabled()
    await user.click(codeField())
    await user.paste('123 456')
    expect(codeField()).toHaveValue('123456')
    await user.click(turnOnButton())
    await screen.findByTestId('recovery-codes-list')
    expect(calls.confirm).toEqual([{ totp_code: '123456' }])
  })

  it('turns Arabic digits into the ASCII the server compares', async () => {
    const user = userEvent.setup()
    const calls = mockTotpServer()
    await openSecurity()
    await reachSetup(user)
    await user.click(codeField())
    await user.paste('١٢٣٤٥٦')
    await user.click(turnOnButton())
    await screen.findByTestId('recovery-codes-list')
    expect(calls.confirm).toEqual([{ totp_code: '123456' }])
  })

  it('updates the store on confirm, because the server turned two-step on there (PF-3)', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    await reachSetupCodes(user)
    expect(mfaInStore()).toBe(true)
  })

  it('shows the eight codes and holds Finish until they are saved', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    const list = await reachSetupCodes(user)
    for (const code of CODES) expect(list).toHaveTextContent(code)
    expect(within(list).getAllByRole('listitem')).toHaveLength(8)
    expect(finishButton()).toBeDisabled()
    await user.click(savedBox())
    expect(finishButton()).toBeEnabled()
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(twoStepSwitch()).toBeChecked()
    await waitFor(() => expect(twoStepSwitch()).toHaveFocus())
  })

  it('moves focus to the step heading when the codes appear', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    await reachSetupCodes(user)
    expect(screen.getByRole('heading', { name: 'Save your recovery codes' })).toHaveFocus()
  })
})

describe('closing and failing before the code is confirmed', () => {
  it('closing leaves the switch off and calls nothing else; turning on again starts over', async () => {
    const user = userEvent.setup()
    const calls = mockTotpServer()
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '12')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls.confirm).toEqual([])
    expect(twoStepSwitch()).not.toBeChecked()
    expect(mfaInStore()).toBe(false)

    await reachSetup(user)
    expect(codeField()).toHaveValue('')
    expect(calls.setup).toBe(2)
  })

  it('shows a wrong code inline, once, keeps the step and hands focus to the field', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '000000')
    await user.click(turnOnButton())
    const alert = await screen.findByRole('alert')
    // The server answers a replay the same way, so the sentence has to cover both.
    expect(alert).toHaveTextContent("That code didn't work. Each code works once, so if you've just used it, wait for the next one")
    expect(codeField()).toHaveAttribute('aria-invalid', 'true')
    expect(codeField()).toHaveFocus()
    expect(toast.error).not.toHaveBeenCalled()
    expect(mfaInStore()).toBe(false)
    await user.type(codeField(), '1')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says set-up ended on the 409 of a confirm with no pending secret', async () => {
    const user = userEvent.setup()
    mockTotpServer({ confirm: () => HttpResponse.json(authBody.mfaNotSetUp, { status: 409 }) })
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('This set-up has ended.')
    expect(mfaInStore()).toBe(false)
  })

  it('refuses to close while the confirm is out: the server may be turning two-step on', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ confirm: reply })
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
    await user.keyboard('{Escape}')
    await settle()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // The X goes rather than dies, and it comes back if the call fails (below).
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await answer(HttpResponse.json({ mfa_enabled: true }))
    await screen.findByTestId('recovery-codes-list')
  })

  it('reads a 409 on set-up as a stale store: the switch comes on and no dialog opens (PF-2)', async () => {
    const user = userEvent.setup()
    mockTotpServer({ setup: () => HttpResponse.json(authBody.mfaAlreadyOn, { status: 409 }) })
    await openSecurity()
    await user.click(twoStepSwitch())
    await waitFor(() => expect(twoStepSwitch()).toBeChecked())
    expect(mfaInStore()).toBe(true)
    expect(toast.info).toHaveBeenCalledWith(
      "Two-step verification was already on. If you don't have your recovery codes, use Get new codes.",
      expect.anything(),
    )
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports a failed set-up once and leaves the switch off', async () => {
    const user = userEvent.setup()
    mockTotpServer({ setup: () => HttpResponse.json(authBody.internal, { status: 500 }) })
    await openSecurity()
    await user.click(twoStepSwitch())
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith("Couldn't start two-step set-up.", expect.anything())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(twoStepSwitch()).not.toBeChecked()
  })
})
