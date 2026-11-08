// Visited sections stay mounted under `hidden`, so an overlay a section opened (a ConfirmDialog, a
// Select's list) would outlive a browser Back or Forward to another section: over the wrong card, and
// closing it would drop focus to <body>. While one is open, a change of section is refused, silently,
// as the codes step refuses one; with none open, Back moves between sections as before.
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserHistory, type RouterHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/components/layout/theme-provider'
import { renderRouteAt } from '@/routes/__tests__/-renderRoute'

import { PreferencesSection } from '../PreferencesSection'
import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { fakeSection, sectionsOf } from './fakeSections'
import { mockSecurityCards } from './securityCardsFixtures'
import { mockTotpServer, signIn, signOutOfStore } from './securityFixtures'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const SECTIONS = { profile: fakeSection('profile').Section, preferences: PreferencesSection, security: SecuritySection }

let history: RouterHistory

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  history = createBrowserHistory()
})
afterEach(async () => {
  await signOutOfStore()
  history.destroy()
  window.history.replaceState(null, '', '/')
})

/** On `from`, then a section link to `to`: a real entry behind, so Back has somewhere to go. */
async function between(from: string, to: string) {
  signIn(false)
  const router = await renderRouteAt({
    routePath: '/settings',
    routeOptions: {
      component: () => (
        <ThemeProvider>
          <SettingsPageView sections={sectionsOf(SECTIONS)} />
        </ThemeProvider>
      ),
      validateSearch: validateSettingsSearch,
    },
    path: '/',
    history,
  })
  for (const section of [from, to]) {
    await act(async () => {
      void router.navigate({ to: '/settings', search: { section } } as never)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
  return router
}

const pressBack = () =>
  act(async () => {
    window.history.back()
    await new Promise((resolve) => setTimeout(resolve, 60))
  })

const sectionOf = (router: { state: { location: { search: unknown } } }) =>
  (router.state.location.search as { section?: string }).section

describe('an overlay open when the browser goes Back', () => {
  it('keeps "Sign out of all other sessions?" over Security, and its opener takes the focus back', async () => {
    mockTotpServer()
    mockSecurityCards()
    const user = userEvent.setup()
    const router = await between('preferences', 'security')
    await user.click(await screen.findByTestId('revoke-all-sessions'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Sign out of all other sessions?' })
    await pressBack()
    expect(sectionOf(router)).toBe('security')
    expect(screen.getByTestId('settings-section-security')).toBeVisible()
    expect(dialog).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('revoke-all-sessions')).toHaveFocus()
    // Nothing open now: Back goes to the section before.
    await pressBack()
    expect(sectionOf(router)).toBe('preferences')
  })

  it("keeps the date format's list over Preferences, so a pick edits the field on screen", async () => {
    const user = userEvent.setup()
    const router = await between('profile', 'preferences')
    await user.click(screen.getByRole('combobox', { name: 'Date format' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()
    await pressBack()
    expect(sectionOf(router)).toBe('preferences')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: /\d{4}-\d{2}-\d{2}/ }))
    expect(screen.getByRole('combobox', { name: 'Date format' })).toBeVisible()
  })
})
