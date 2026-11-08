// What the user sees while a call is out, and when one fails in a way the handler doesn't answer for.
// Set-up and new codes hash eight codes on the server, about two seconds, with nothing else to see.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { authBody } from '@/test/authFixtures'
import { server } from '@/test/mocks/server'

import {
  USER, codeField, getNewCodesButton, held, mfaInStore, mockTotpServer, openSecurity, reachNewCodesForm, reachSetup,
  signOutOfStore, turnOnButton, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const spinnerIn = (el: Element) => el.querySelector('.animate-spin')

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('while a call is out', () => {
  it('shows a spinner beside the switch during set-up, and the switch keeps focus', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ setup: reply })
    await openSecurity()
    await user.click(twoStepSwitch())
    const row = document.getElementById('two-step') as HTMLElement
    await waitFor(() => expect(spinnerIn(row)).toBeInTheDocument())
    expect(twoStepSwitch()).toHaveFocus()
    expect(twoStepSwitch()).toHaveAttribute('aria-busy', 'true')
    await answer(HttpResponse.json(authBody.internal, { status: 500 }))
    await waitFor(() => expect(spinnerIn(row)).toBeNull())
  })

  it('shows one on Turn on, drawn in the button\'s own colour, and hides the X until the call ends', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ confirm: reply })
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '123456')
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
    await user.click(turnOnButton())
    const spinner = spinnerIn(turnOnButton())
    expect(spinner).toHaveClass('text-current')
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(turnOnButton()).toBeEnabled()
    await answer(HttpResponse.json(authBody.totpInvalid, { status: 400 }))
    await screen.findByRole('alert')
    expect(spinnerIn(turnOnButton())).toBeNull()
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('says Generating on "Get new codes", and hides the X', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ regenerate: reply })
    await openSecurity({ mfa: true })
    await user.type(await reachNewCodesForm(user), '123456')
    await user.click(getNewCodesButton())
    const button = screen.getByRole('button', { name: 'Generating…' })
    expect(spinnerIn(button)).toHaveClass('text-current')
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await answer(HttpResponse.json({ recovery_codes: ['AAAA2222'] }))
    await screen.findByTestId('recovery-codes-list')
  })

  it('shows one on Turn off', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ disable: reply })
    await openSecurity({ mfa: true })
    await user.click(twoStepSwitch())
    await screen.findByRole('status')
    await user.type(codeField(), '123456')
    const button = screen.getByRole('button', { name: 'Turn off' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
    expect(spinnerIn(button)).toHaveClass('text-current')
    await answer(HttpResponse.json({ mfa_enabled: false }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })
})

// A confirm, a turn-off or new codes whose reply never came: SecurityLostReply.test.tsx.

describe('a 401 on a session route', () => {
  beforeEach(() => {
    document.cookie = 'dms_csrf=x'
  })

  afterEach(() => {
    document.cookie = 'dms_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
  })

  // client.ts probes /auth/me: this session lives, so the 401 reaches the dialog, as a failure and
  // never as a wrong code.
  it('reads as a failed call when the session is alive', async () => {
    const user = userEvent.setup()
    mockTotpServer({ confirm: () => HttpResponse.json(authBody.unauthorized, { status: 401 }) })
    server.use(http.get('*/api/v1/auth/me', () => HttpResponse.json(USER)))
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("That didn't go through. Try again.")
    expect(alert).not.toHaveTextContent(/didn.t work/i)
    expect(toast.error).not.toHaveBeenCalled()
    expect(mfaInStore()).toBe(false)
  })
})

describe('a QR code that fails to draw', () => {
  it('leaves no blank tile: it says so, and the key is still there', async () => {
    const user = userEvent.setup()
    vi.mocked(QRCode.toDataURL).mockImplementationOnce(() => Promise.reject(new Error('too long')))
    mockTotpServer()
    await openSecurity()
    const dialog = await reachSetup(user)
    expect(await within(dialog).findByText(/Couldn't draw the QR code/)).toBeInTheDocument()
    expect(dialog.querySelector('.bg-white')).toBeNull()
    expect(within(dialog).queryByRole('img', { name: /QR code/ })).toBeNull()
    expect(within(dialog).getByText('ABCD EFGH IJKL')).toBeInTheDocument()
  })
})
