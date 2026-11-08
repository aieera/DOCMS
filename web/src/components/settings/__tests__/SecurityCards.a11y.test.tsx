// Axe in each mode and the no-literal check for the Security section with every part filled: two
// sessions and a phone, two passkeys, every method, an enrolment waiting for its code, and each
// dialog these parts open. Dialogs render in a portal, so both checks look at `document.body`.
import { act, screen, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import { AXE_MODES, expectNoAxeViolations, inMode, type AxeMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import {
  ALL_METHODS, EMAIL_MASK, IPHONE_SAFARI, IPV4, IPV6, PHONE_MASK, S3, TWO_PASSKEYS, TWO_SESSIONS, mockSecurityCards, session,
} from './securityCardsFixtures'
import { restoreWebAuthn, withWebAuthn } from './webauthnBrowser'
import { signIn, signOutOfStore } from './securityFixtures'
import { sectionsOf } from './fakeSections'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

// Fixture data only: addresses, masked destinations and the names the user gave the passkeys.
const ALLOW = [IPV4, IPV6, EMAIL_MASK, PHONE_MASK, ...TWO_PASSKEYS.map((p) => p.name)]

function open(mode: AxeMode = 'light') {
  mockSecurityCards({
    sessions: [...TWO_SESSIONS, session(S3, { user_agent: IPHONE_SAFARI, ip_address: IPV6 })],
    passkeys: TWO_PASSKEYS,
    methods: ALL_METHODS,
  })
  signIn(true)
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: {
      component: () => inMode(<SettingsPageView sections={sectionsOf({ security: SecuritySection })} />, mode),
      validateSearch: validateSettingsSearch,
    },
    path: '/settings?section=security',
  })
}

interface Stop {
  name: string
  reach: (user: UserEvent) => Promise<unknown>
}

const ready = () => screen.findByTestId('mfa-method-list')

const STOPS: Stop[] = [
  { name: 'the section', reach: async () => { await ready(); await screen.findByTestId('passkey-list') } },
  {
    name: 'an email code on its way',
    reach: async (user) => {
      await ready()
      await user.click(screen.getByTestId('mfa-enroll-email'))
      await screen.findByTestId('mfa-verify-code-email')
    },
  },
  {
    name: 'sign out of all other sessions',
    reach: async (user) => {
      await user.click(await screen.findByTestId('revoke-all-sessions'))
      await screen.findByRole('alertdialog')
    },
  },
  {
    name: 'add a passkey',
    reach: async (user) => {
      await user.click(await screen.findByTestId('add-passkey'))
      await screen.findByTestId('add-passkey-dialog')
    },
  },
  {
    name: 'remove a passkey',
    reach: async (user) => {
      await user.click(await screen.findByTestId('remove-passkey-cred-1'))
      await screen.findByRole('alertdialog')
    },
  },
  {
    name: 'remove a method',
    reach: async (user) => {
      await ready()
      await user.click(within(screen.getByTestId('mfa-method-email')).getByRole('button'))
      await screen.findByRole('alertdialog')
    },
  },
]

beforeEach(() => {
  withWebAuthn()
})
afterEach(async () => {
  signOutOfStore()
  restoreWebAuthn()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe.each(AXE_MODES)('axe, %s', (mode) => {
  it.each(STOPS)('$name', async ({ reach }) => {
    await open(mode)
    await reach(userEvent.setup())
    await expectNoAxeViolations(document.body)
  })
})

describe('no literal text', () => {
  it.each(STOPS)('$name', async ({ reach }) => {
    await installPseudoLocale()
    await open()
    await reach(userEvent.setup())
    expect(findLiteralText(document.body, ALLOW)).toEqual([])
  })
})
