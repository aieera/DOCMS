// The Notifications section when a read fails, under axe in every mode, and with no English literal.
// What it shows is in NotificationsSection.test.tsx.
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

import { NotificationsSection } from '../NotificationsSection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { sectionsOf } from './fakeSections'
import { FIXTURE_ZONE, fakeNotifications, openLoaded, openNotifications, serverDnd, serverSnooze } from './notificationsFixtures'

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true })
})

afterEach(async () => {
  useAuthStore.setState({ isAuthenticated: false })
  vi.restoreAllMocks()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('when a read fails', () => {
  it('has nothing to edit, says so once and retries (a PUT would replace rows it never read)', async () => {
    const api = fakeNotifications()
    api.failReads.add('matrix')
    const toastError = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await openNotifications()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.getAllByText("Couldn't load your notification settings.")).toHaveLength(1)
    expect(screen.queryByTestId('prefs-cell-comment.mention-email')).toBeNull()
    expect(screen.queryByTestId('prefs-digest-comment.mention-email')).toBeNull()
    expect(toastError).not.toHaveBeenCalled()
    api.failReads.clear()
    await user.click(retry)
    expect(await screen.findByTestId('prefs-cell-comment.mention-email')).toBeInTheDocument()
  })

  it('keeps the other cards when only one read fails', async () => {
    const api = fakeNotifications()
    api.failReads.add('snoozes')
    await openNotifications()
    await screen.findByTestId('prefs-cell-comment.mention-email')
    expect(await screen.findByTestId('dnd-start')).toBeInTheDocument()
    expect(await within(screen.getByTestId('prefs-snoozes-section')).findByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})

describe('accessibility and copy', () => {
  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    fakeNotifications({ dnd: serverDnd('22:00', '07:00'), snoozes: [serverSnooze('s-1', '*', 'Holiday')] })
    await renderSection(mode)
    await screen.findByTestId('snooze-row-s-1')
    await expectNoAxeViolations(document.body)
  })

  it('has no English literal under the pseudo-locale', async () => {
    fakeNotifications({ dnd: serverDnd('22:00', '07:00'), snoozes: [serverSnooze('s-1', 'comment.mention', 'Holiday'), serverSnooze('s-2', '*')] })
    await installPseudoLocale()
    await openLoaded()
    await screen.findByTestId('snooze-row-s-2')
    expect(findLiteralText(document.body, ['Holiday', FIXTURE_ZONE, '22:00', '07:00'])).toEqual([])
  })

  it('has no English literal in the empty snooze text', async () => {
    fakeNotifications()
    await installPseudoLocale()
    await openLoaded()
    await within(screen.getByTestId('prefs-snoozes-section')).findByRole('link')
    expect(findLiteralText(screen.getByTestId('prefs-snoozes-section'))).toEqual([])
  })
})

async function renderSection(mode: (typeof AXE_MODES)[number]) {
  await renderRouteAt({
    routePath: '/settings',
    routeOptions: {
      component: () => inMode(<SettingsPageView sections={sectionsOf({ notifications: NotificationsSection })} />, mode),
      validateSearch: validateSettingsSearch,
    },
    path: '/settings?section=notifications',
  })
  await screen.findByTestId('prefs-cell-comment.mention-email')
}
