// A reply that never came: no answer at all, or a gateway's 502, 503 or 504. The server commits first
// and answers after, so the call may have gone through. Where /auth/me can tell (set-up confirm and
// turn-off), it is asked and its answer wins; where it can't, or the read fails too, the dialog says
// SeDoc couldn't tell, never "That didn't go through" (C I-1). A real answer (a 500) is not in doubt.
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { authBody } from '@/test/authFixtures'
import { server } from '@/test/mocks/server'

import {
  USER, codeField, getNewCodesButton, mfaInStore, mockTotpServer, openSecurity, reachNewCodesForm, reachSetup,
  signOutOfStore, turnOnButton, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const lost = () => HttpResponse.error()
const gateway = (status: number) => () => new HttpResponse('upstream gone', { status })
const me = (mfaEnabled: boolean) =>
  server.use(http.get('*/api/v1/auth/me', () => HttpResponse.json({ ...USER, mfa_enabled: mfaEnabled })))
const meFails = () => server.use(http.get('*/api/v1/auth/me', () => HttpResponse.json(authBody.internal, { status: 500 })))

const UNKNOWN_ON =
  "SeDoc couldn't tell whether two-step verification was turned on. Enter the next code from your authenticator app and press Turn on: either way, your recovery codes come next."
const UNKNOWN_OFF =
  "SeDoc couldn't tell whether two-step verification was turned off. Try again with the next code from your authenticator app: if it's already off, you'll be told."
const UNKNOWN_OFF_RECOVERY =
  "SeDoc couldn't tell whether two-step verification was turned off. Try again: if it's already off, you'll be told."
const UNKNOWN_CODES =
  "SeDoc couldn't tell whether new codes were made. If they were, your old codes no longer work. Try again with the next code from your authenticator app to get a set you can save."

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('set-up: a confirm with no reply', () => {
  async function submit() {
    const user = userEvent.setup()
    await openSecurity()
    await reachSetup(user)
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
  }

  it.each([['no reply', lost], ['a 504', gateway(504)]])(
    'after %s, asks the server and shows the codes when two-step is on: the held codes are live',
    async (_name, reply) => {
      mockTotpServer({ confirm: reply })
      me(true)
      await submit()
      expect(await screen.findByTestId('recovery-codes-list')).toBeInTheDocument()
      expect(mfaInStore()).toBe(true)
    },
  )

  it.each([['no reply', lost], ['a 502', gateway(502)], ['a 503', gateway(503)]])(
    'after %s with two-step still off, says it could not tell, on the code step',
    async (_name, reply) => {
      mockTotpServer({ confirm: reply })
      me(false)
      await submit()
      expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN_ON)
      expect(screen.queryByTestId('recovery-codes-list')).toBeNull()
      expect(mfaInStore()).toBe(false)
    },
  )

  it('says the same when that read fails too, with one report', async () => {
    mockTotpServer({ confirm: lost })
    meFails()
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN_ON)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does not ask after a real answer: a 500 is the server saying no', async () => {
    const read = vi.fn(() => HttpResponse.json({ ...USER, mfa_enabled: true }))
    mockTotpServer({ confirm: () => HttpResponse.json(authBody.internal, { status: 500 }) })
    server.use(http.get('*/api/v1/auth/me', read))
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent("That didn't go through. Try again.")
    expect(read).not.toHaveBeenCalled()
  })
})

describe('turning off: a reply that never came', () => {
  async function submit(proof: 'totp' | 'recovery' = 'totp') {
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await user.click(twoStepSwitch())
    await screen.findByRole('alertdialog')
    if (proof === 'recovery') await user.click(screen.getByRole('button', { name: 'Use a recovery code instead' }))
    await user.type(proof === 'totp' ? codeField() : screen.getByLabelText('Recovery code'), proof === 'totp' ? '123456' : 'ABCDEFGH')
    const button = screen.getByRole('button', { name: 'Turn off' })
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
  }

  it.each([['no reply', lost], ['a 504', gateway(504)]])(
    'after %s, asks the server: two-step is off, so the switch says so',
    async (_name, reply) => {
      mockTotpServer({ disable: reply })
      me(false)
      await submit()
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(mfaInStore()).toBe(false)
      expect(twoStepSwitch()).not.toBeChecked()
    },
  )

  it('says it could not tell while the server still reads on, and keeps the dialog', async () => {
    mockTotpServer({ disable: gateway(503) })
    me(true)
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN_OFF)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(mfaInStore()).toBe(true)
  })

  it('says it could not tell after a recovery code, when the read fails too', async () => {
    mockTotpServer({ disable: lost })
    meFails()
    await submit('recovery')
    expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN_OFF_RECOVERY)
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('new codes: a reply that never came', () => {
  it.each([['no reply', lost], ['a 502', gateway(502)], ['a 504', gateway(504)]])(
    'after %s, says the old codes may be dead, since nothing can tell',
    async (_name, reply) => {
      const user = userEvent.setup()
      mockTotpServer({ regenerate: reply })
      await openSecurity({ mfa: true })
      await user.type(await reachNewCodesForm(user), '123456')
      await user.click(getNewCodesButton())
      expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN_CODES)
      expect(screen.queryByTestId('recovery-codes-list')).toBeNull()
    },
  )
})
