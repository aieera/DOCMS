// Axe in each mode and the no-literal check, for every dialog and every step. Dialogs render in a
// portal, so both look at `document.body`.
import { act, screen } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import { AXE_MODES, expectNoAxeViolations, inMode, type AxeMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { sectionsOf } from './fakeSections'
import {
  CODES, NEW_CODES, mockTotpServer, reachNewCodes, reachNewCodesForm, reachSetup, reachSetupCodes, signIn, signOutOfStore,
  twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

// Fixture data only.
const ALLOW = ['ABCD EFGH IJKL', ...CODES, ...NEW_CODES]

function open(mfa: boolean, mode: AxeMode = 'light') {
  signIn(mfa)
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
  mfa: boolean
  reach: (user: UserEvent) => Promise<unknown>
}

const STOPS: Stop[] = [
  {
    name: 'set-up, first step',
    mfa: false,
    reach: async (user) => {
      await reachSetup(user)
      await screen.findByRole('img')
    },
  },
  { name: 'set-up, codes step', mfa: false, reach: reachSetupCodes },
  {
    name: 'turn off',
    mfa: true,
    reach: async (user) => {
      await user.click(twoStepSwitch())
      await screen.findByRole('alertdialog')
    },
  },
  { name: 'new codes, first step', mfa: true, reach: reachNewCodesForm },
  { name: 'new codes, codes step', mfa: true, reach: reachNewCodes },
]

afterEach(async () => {
  signOutOfStore()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe.each(AXE_MODES)('axe, %s', (mode) => {
  it.each(STOPS)('$name', async ({ mfa, reach }) => {
    mockTotpServer()
    await open(mfa, mode)
    await reach(userEvent.setup())
    await expectNoAxeViolations(document.body)
  })
})

describe('no literal text', () => {
  it.each(STOPS)('$name', async ({ mfa, reach }) => {
    mockTotpServer()
    await installPseudoLocale()
    await open(mfa)
    await reach(userEvent.setup())
    expect(findLiteralText(document.body, ALLOW)).toEqual([])
  })
})
