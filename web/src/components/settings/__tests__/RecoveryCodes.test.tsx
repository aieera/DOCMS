// "Get new codes". DEF-01: regenerating used to re-run POST /auth/mfa/setup, which replaced the TOTP
// secret while MFA stayed on and locked the user out of their authenticator. It must never call it.
// The six cases of the old page's mfa.recovery.test.tsx live on here (PF-6).
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { isRedirect } from '@tanstack/react-router'
import i18n from 'i18next'
import { HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copyText } from '@/lib/clipboard'
import { downloadText } from '@/lib/download'
import { Route } from '@/routes/_authenticated/settings/security/mfa_.recovery'
import { authBody } from '@/test/authFixtures'

import arCommon from '../../../../public/locales/ar/common.json'
import {
  NEW_CODES, finishButton, getNewCodesButton, mfaInStore, mockTotpServer, openSecurity, reachNewCodes, reachNewCodesForm,
  savedBox, signOutOfStore, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn(async () => {}) }))
vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  downloadText: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

async function openDialog() {
  const user = userEvent.setup()
  await openSecurity({ mfa: true })
  return { user, input: await reachNewCodesForm(user) }
}

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('the Recovery codes row', () => {
  it('is absent while two-step is off', async () => {
    mockTotpServer()
    await openSecurity({ mfa: false })
    expect(document.getElementById('recovery-codes')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Get new codes' })).toBeNull()
  })

  it('shows while two-step is on, and says what getting new codes does', async () => {
    mockTotpServer()
    await openSecurity({ mfa: true })
    const row = document.getElementById('recovery-codes') as HTMLElement
    expect(within(row).getByText('Recovery codes')).toBeInTheDocument()
    expect(within(row).getByText('Each code works once. Getting new codes replaces the old ones.')).toBeInTheDocument()
  })
})

describe('getting new codes', () => {
  it('asks for the six digits in a labelled numeric one-time-code input', async () => {
    mockTotpServer()
    const { input } = await openDialog()
    expect(screen.getByLabelText('Authenticator code')).toBe(input)
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(input).toHaveAttribute('dir', 'ltr')
    expect(input).toHaveFocus()
    expect(getNewCodesButton()).toBeDisabled()
  })

  it('takes digits only, six at most', async () => {
    mockTotpServer()
    const { user, input } = await openDialog()
    await user.type(input, '12a3456789')
    expect(input).toHaveValue('123456')
  })

  it('posts the code and shows the new codes; never calls /auth/mfa/setup', async () => {
    const calls = mockTotpServer()
    await openSecurity({ mfa: true })
    const list = await reachNewCodes(userEvent.setup())
    for (const c of NEW_CODES) expect(list).toHaveTextContent(c)
    expect(calls.regenerate).toEqual([{ totp_code: '123456' }])
    expect(calls.setup).toBe(0)
  })

  it('shows a rejected code inline and keeps the form', async () => {
    const calls = mockTotpServer()
    const { user, input } = await openDialog()
    await user.type(input, '000000')
    await user.click(getNewCodesButton())
    const alert = await screen.findByRole('alert')
    // Exact here: this route tells a replay apart, so no hedge is needed.
    expect(alert).toHaveTextContent("That code didn't work. Enter the current 6-digit code from your authenticator app.")
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(input).toHaveFocus()
    expect(screen.queryByTestId('recovery-codes-list')).toBeNull()
    expect(calls.setup).toBe(0)
    expect(toast.error).not.toHaveBeenCalled()
  })

  // The old page's "Regenerate": every new set needs a fresh code, nothing re-posts the old one.
  it('asks for a fresh code the next time instead of re-posting the old one', async () => {
    const calls = mockTotpServer()
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await reachNewCodesForm(user)).toHaveValue('')
    expect(calls.regenerate).toHaveLength(1)
    expect(calls.setup).toBe(0)
  })

  // Review M-6: the code on screen right after sign-in is in the time-step sign-in just used, so the
  // server refuses it as a replay. "That code didn't work" sent users retyping the same code.
  it('tells the user to wait for the next code when the code was already used', async () => {
    mockTotpServer()
    const { user, input } = await openDialog()
    await user.type(input, '654321')
    await user.click(getNewCodesButton())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Wait for the next code from your authenticator app, then try again.')
    expect(alert).not.toHaveTextContent(/didn.t work/i)
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.queryByTestId('recovery-codes-list')).toBeNull()
  })

  it('reads a 409 as two-step being off, and the store catches up (PF-2)', async () => {
    mockTotpServer({ regenerate: () => HttpResponse.json(authBody.mfaNotOn, { status: 409 }) })
    const { user, input } = await openDialog()
    await user.type(input, '123456')
    await user.click(getNewCodesButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Turn on two-step verification with an authenticator app before generating recovery codes.',
    )
    expect(mfaInStore()).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(twoStepSwitch()).toHaveFocus())
  })

  it('holds Finish until the codes are saved', async () => {
    mockTotpServer()
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    expect(screen.getByRole('heading', { name: 'Save your new recovery codes' })).toHaveFocus()
    expect(finishButton()).toBeDisabled()
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(getNewCodesButton()).toHaveFocus())
    expect(mfaInStore()).toBe(true)
  })
})

describe('the codes', () => {
  it('sit in two mono columns, read LTR in any locale', async () => {
    mockTotpServer()
    await openSecurity({ mfa: true })
    const list = await reachNewCodes(userEvent.setup())
    expect(list).toHaveAttribute('dir', 'ltr')
    expect(list).toHaveClass('grid-cols-2')
    for (const item of within(list).getAllByRole('listitem')) expect(item).toHaveClass('font-mono')
  })

  it('copy as one code a line', async () => {
    mockTotpServer()
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    await user.click(screen.getByRole('button', { name: 'Copy all' }))
    expect(copyText).toHaveBeenCalledWith(NEW_CODES.join('\n'))
  })

  it('download as sedoc-recovery-codes.txt', async () => {
    mockTotpServer()
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    await user.click(screen.getByRole('button', { name: 'Download .txt' }))
    expect(downloadText).toHaveBeenCalledWith(`${NEW_CODES.join('\n')}\n`, 'sedoc-recovery-codes.txt')
  })

  it('report a failed copy, once', async () => {
    mockTotpServer()
    vi.mocked(copyText).mockRejectedValueOnce(new Error('denied'))
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    await user.click(screen.getByRole('button', { name: 'Copy all' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('in Arabic', () => {
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('shows the wait-for-the-next-code message', async () => {
    mockTotpServer()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const user = userEvent.setup()
    await openSecurity({ mfa: true })
    await user.click(screen.getByRole('button', { name: arCommon.settings.security.get_new_codes }))
    await user.type(screen.getByLabelText(arCommon.settings.recovery.code_label), '654321')
    await user.click(screen.getByRole('button', { name: arCommon.settings.security.get_new_codes }))
    expect(await screen.findByRole('alert')).toHaveTextContent('انتظر الرمز التالي من تطبيق المصادقة، ثم حاول مرة أخرى.')
  })
})

describe('the old URL', () => {
  it('redirects to the row, replacing history (PF-40)', () => {
    const beforeLoad = Route.options.beforeLoad as unknown as () => void
    let thrown: unknown
    try {
      beforeLoad()
    } catch (e) {
      thrown = e
    }
    expect(isRedirect(thrown)).toBe(true)
    expect((thrown as { options: unknown }).options).toMatchObject({
      to: '/settings',
      search: { section: 'security' },
      hash: 'recovery-codes',
      replace: true,
    })
  })
})
