// /forgot-password and /reset-password in every state they draw: axe in light, dark and RTL, and no
// English typed into the page (the pseudo-locale). Behaviour: -forgot-reset.test.tsx. /forgot-password
// is drawn with the gate stated; /reset-password is live, so it is always drawn with the gate off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import i18n from 'i18next'

const gate = vi.hoisted(() => ({ on: false }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: p, ...opts } as never),
  }
})
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: (cap: Parameters<typeof actual.can>[0]) => (cap === 'auth.passwordReset' ? gate.on : actual.can(cap)) }
})
vi.mock('@/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/auth')>()),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
}))

import { forgotPassword, resetPassword } from '@/api/auth'
import { authBody, axiosFailure } from '@/test/authFixtures'
import { AXE_MODES, expectNoAxeViolations } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'
import { GOOD_PASSWORD, typePasswords } from './-authRoute'
import { fillForgot, GENERIC_SENT, openForgot, openReset, sendLink, submitReset } from './-forgotResetPage'

beforeEach(() => {
  gate.on = false
  localStorage.clear()
  vi.mocked(forgotPassword).mockReset().mockResolvedValue(GENERIC_SENT)
  vi.mocked(resetPassword).mockReset().mockResolvedValue(undefined)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('forgot and reset — every state', () => {
  const gated = (on: boolean) => {
    gate.on = on
  }

  it.each(AXE_MODES)('ask-admin has no axe violations in %s', async (mode) => {
    await openForgot(mode)
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the forgot form and its sent step have no axe violations in %s', async (mode) => {
    gated(true)
    await openForgot(mode)
    await expectNoAxeViolations(document.body)
    fillForgot('acme', 'a@b.co')
    sendLink()
    await screen.findByText(GENERIC_SENT.message)
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the reset form has no axe violations in %s, nor with its alert', async (mode) => {
    vi.mocked(resetPassword).mockRejectedValue(axiosFailure(410, authBody.resetGone))
    await openReset(undefined, mode)
    await expectNoAxeViolations(document.body)
    typePasswords(GOOD_PASSWORD)
    submitReset()
    await screen.findByRole('alert')
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the invalid reset link has no axe violations in %s', async (mode) => {
    await openReset('/reset-password', mode)
    await expectNoAxeViolations(document.body)
  })

  it('has no literal text in ask-admin, the reset form, the invalid link, the forgot form or its sent step', async () => {
    await installPseudoLocale()
    const off = await openForgot()
    expect(findLiteralText(document.body)).toEqual([])
    off.unmountTree()

    // The reset pages are live with the gate off.
    const reset = await openReset()
    expect(findLiteralText(document.body)).toEqual([])
    reset.unmountTree()

    const invalid = await openReset('/reset-password')
    expect(findLiteralText(document.body)).toEqual([])
    invalid.unmountTree()

    gated(true)
    await openForgot()
    expect(findLiteralText(document.body)).toEqual([])
    fillForgot('acme', 'a@b.co')
    sendLink()
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument())
    expect(findLiteralText(document.body)).toEqual([])
  })
})
