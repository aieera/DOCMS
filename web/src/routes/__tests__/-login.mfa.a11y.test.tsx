// The second-factor steps under axe (light, dark, RTL) and the pseudo-locale, and their Arabic: the
// masked destinations stay isolated LTR runs inside RTL rows and sentences.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import i18n from 'i18next'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: '/login', ...opts } as never),
  }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  login: vi.fn(),
  verifyMFA: vi.fn(),
  verifyRecoveryCode: vi.fn(),
}))
vi.mock('@/api/mfa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/mfa')>()),
  listEnrolledMethodsByMFASession: vi.fn(),
  startEmailOTP: vi.fn(),
  startSMSOTP: vi.fn(),
  startPushChallenge: vi.fn(),
}))
vi.mock('@/api/webauthn', () => ({ isWebAuthnSupported: vi.fn(() => false), loginWithPasskey: vi.fn() }))

import arAuth from '../../../public/locales/ar/auth.json'
import arCommon from '../../../public/locales/ar/common.json'
import { verifyMFA } from '@/api/auth'
import { listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge } from '@/api/mfa'
import { authBody, axiosFailure, mfaMethod as M } from '@/test/authFixtures'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import { restoreLocation, stubLocation } from '@/test/location'
import { card, reachChallenge } from './-loginPage'

const DESTINATIONS = ['a***e@example.com', '***2671']
const ALL = [M.totp, M.push, M.email, M.sms]

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.mocked(listEnrolledMethodsByMFASession).mockResolvedValue([M.totp])
  vi.mocked(startEmailOTP).mockResolvedValue(undefined)
  vi.mocked(startPushChallenge).mockResolvedValue({ challenge_id: 'ch-1' })
  stubLocation()
})
afterEach(async () => {
  restoreLocation()
  vi.unstubAllEnvs()
  await act(async () => { await i18n.changeLanguage('en') })
})

// From the picker to each step, by test id, so it works in every locale.
const toPicker = async () => undefined
const toVerify = async () => {
  fireEvent.click(screen.getByTestId('mfa-pick-email'))
  await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
}
const toPush = async () => {
  fireEvent.click(screen.getByTestId('mfa-pick-push'))
  await waitFor(() => expect(card()).toHaveAttribute('data-step', 'mfa-verify'))
}
const toRecovery = async () => {
  await toVerify()
  fireEvent.click(screen.getByTestId('mfa-use-recovery'))
}

describe.each([
  ['picker', 'mfa-picker', toPicker],
  ['code', 'mfa-verify', toVerify],
  ['push', 'mfa-verify', toPush],
  ['recovery code', 'mfa-recovery', toRecovery],
] as const)('sign-in, the %s step', (_name, step, enter) => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    await reachChallenge(ALL, (ui) => inMode(ui, mode))
    await enter()
    expect(card()).toHaveAttribute('data-step', step)
    await expectNoAxeViolations(document.body)
  })

  it('renders no literal text', async () => {
    await installPseudoLocale()
    await reachChallenge(ALL)
    await enter()
    expect(card()).toHaveAttribute('data-step', step)
    expect(findLiteralText(card(), DESTINATIONS)).toEqual([])
  })
})

describe('sign-in, a refused code', () => {
  it('has no axe violations with the alert, and no literal text in it', async () => {
    vi.mocked(verifyMFA).mockRejectedValue(axiosFailure(401, authBody.unauthorized))
    await installPseudoLocale()
    await reachChallenge([])
    fireEvent.change(screen.getByTestId('mfa-code'), { target: { value: '123456' } })
    fireEvent.submit(screen.getByTestId('mfa-verify'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(findLiteralText(card())).toEqual([])
    await expectNoAxeViolations(document.body)
  })
})

describe('sign-in, the second factor in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'auth', arAuth, true, true)
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })

  it('names the methods in Arabic, each destination its own LTR isolate in a block that keeps the row\'s side', async () => {
    await reachChallenge([M.totp, M.email, M.sms])
    expect(screen.getByRole('heading', { level: 1, name: 'التحقق بخطوتين' })).toBeInTheDocument()
    expect(screen.getByTestId('mfa-pick-totp')).toHaveTextContent('تطبيق المصادقة')
    for (const bdi of document.querySelectorAll('[data-testid^="mfa-pick-"] bdi')) {
      expect(bdi).toHaveAttribute('dir', 'ltr')
      // Not a <p> or <li> (unicode-bidi: plaintext would put an LTR-only line on the left edge), and
      // no `dir` on the block itself, so it aligns with the method's name.
      expect(bdi.parentElement?.tagName).toBe('SPAN')
      expect(bdi.parentElement).not.toHaveAttribute('dir')
    }
  })

  it('says where the code went with the address isolated inside the sentence', async () => {
    await reachChallenge([M.totp, M.email])
    await toVerify()
    expect(screen.getByRole('heading', { level: 1, name: 'أدخل الرمز الذي أرسلناه إلى بريدك الإلكتروني' })).toBeInTheDocument()
    expect(screen.getByTestId('mfa-verify')).toHaveTextContent('أرسلنا رمزًا إلى a***e@example.com.')
    expect(screen.getByRole('button', { name: 'تحقَّق وتابِع' })).toBeInTheDocument()
  })
})
