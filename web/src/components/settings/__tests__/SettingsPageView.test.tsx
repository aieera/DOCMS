// The frame on a real memory router (SP5's renderRouteAt): sections, the draft across them, the bar,
// the hash. The leave guard is in SettingsPageView.guard.test.tsx.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt, type RoutedTest } from '@/routes/__tests__/-renderRoute'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

import { SettingsPageView } from '../SettingsPageView'
import { SETTINGS_SECTIONS, validateSettingsSearch } from '../settingsSections'
import { DraftRefused } from '../useSettingsDraft'
import { fakeSection, sectionsOf, type FakeSection } from './fakeSections'

function fakes() {
  return {
    profile: fakeSection('profile'),
    preferences: fakeSection('preferences'),
    notifications: fakeSection('notifications'),
    security: fakeSection('security', { rowId: 'recovery-codes' }),
  }
}

function mapOf(f: Partial<Record<keyof ReturnType<typeof fakes>, FakeSection>>) {
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.Section]))
}

function open(path: string, f: ReturnType<typeof fakes>): Promise<RoutedTest> {
  const sections = mapOf(f)
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: { component: () => <SettingsPageView sections={sectionsOf(sections)} />, validateSearch: validateSettingsSearch },
    path,
  })
}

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

describe('validateSettingsSearch', () => {
  it('lists the four sections in page order', () => {
    expect(SETTINGS_SECTIONS).toEqual(['profile', 'preferences', 'notifications', 'security'])
  })

  it.each(['profile', 'preferences', 'notifications', 'security'])('keeps %s', (section) => {
    expect(validateSettingsSearch({ section })).toEqual({ section })
  })

  it.each([[{ section: 'bogus' }], [{}], [{ section: 3 }], [{ section: 'constructor' }], [{ section: ['security'] }]])(
    'falls back to profile for %j',
    (search) => {
      expect(validateSettingsSearch(search)).toEqual({ section: 'profile' })
    },
  )

  it('keeps nothing else from the search', () => {
    expect(validateSettingsSearch({ section: 'security', evil: 'x' })).toEqual({ section: 'security' })
  })
})

describe('<SettingsPageView> frame', () => {
  it('is one page: the h1, the description and a named list of four section links', async () => {
    await open('/settings', fakes())
    expect(screen.getByRole('heading', { level: 1, name: 'My settings' })).toBeInTheDocument()
    expect(screen.getByText('Your profile, how SeDoc looks for you, and what it tells you about.')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Profile', 'Preferences', 'Notifications', 'Security',
    ])
    expect(within(nav).getByRole('link', { name: 'Security' })).toHaveAttribute('href', '/settings?section=security')
  })

  it('stacks the list above the form at 800px and under, 220px beside it above', async () => {
    await open('/settings', fakes())
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(nav).toHaveClass('w-full', 'shell:w-[220px]', 'shell:shrink-0')
    expect(nav.parentElement).toHaveClass('flex-col', 'items-stretch', 'shell:flex-row', 'shell:items-start')
  })

  it('shows Profile with no section in the URL', async () => {
    await open('/settings', fakes())
    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('profile card')).toBeVisible()
  })

  it('marks the section in the URL as the current link', async () => {
    await open('/settings?section=preferences', fakes())
    expect(screen.getByRole('link', { name: 'Preferences' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current')
  })

  it('mounts a section on its first visit and keeps it, hidden, once left', async () => {
    const user = userEvent.setup()
    const f = fakes()
    await open('/settings?section=preferences', f)
    expect(f.notifications.mounts()).toBe(0)
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await waitFor(() => expect(screen.getByText('notifications card')).toBeVisible())
    expect(screen.getByText('preferences card')).not.toBeVisible()
    expect(screen.getByTestId('settings-section-preferences')).toHaveAttribute('hidden')
    await user.click(screen.getByRole('link', { name: 'Preferences' }))
    await waitFor(() => expect(screen.getByText('preferences card')).toBeVisible())
    expect(screen.getByTestId('settings-section-preferences')).not.toHaveAttribute('hidden')
    expect(f.preferences.mounts()).toBe(1)
    expect(f.notifications.mounts()).toBe(1)
    expect(f.security.mounts()).toBe(0)
  })

  it('has no English literal under the pseudo-locale', async () => {
    await installPseudoLocale()
    const f = fakes()
    await open('/settings?section=preferences', f)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('preferences field'), 'x')
    expect(findLiteralText(document.body, ['preferences card', 'row'])).toEqual([])
  })
})

describe('<SettingsPageView> draft', () => {
  it('shows the bar for a draft in any section, and keeps the draft across a section change', async () => {
    const user = userEvent.setup()
    await open('/settings?section=preferences', fakes())
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull()
    await user.type(screen.getByLabelText('preferences field'), 'draft')
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await waitFor(() => expect(screen.getByText('notifications card')).toBeVisible())
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: 'Preferences' }))
    await waitFor(() => expect(screen.getByLabelText('preferences field')).toHaveValue('draft'))
  })

  it('keeps the bar as the last child of the form column', async () => {
    const user = userEvent.setup()
    await open('/settings?section=preferences', fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    const bar = screen.getByRole('region', { name: 'Unsaved changes' })
    expect(bar.parentElement?.lastElementChild).toBe(bar)
    expect(bar.parentElement).toHaveClass('min-w-0', 'flex-1', 'max-w-[760px]', 'flex', 'flex-col', 'gap-5')
  })

  it('keeps a focused field clear of the bar only while the bar is there', async () => {
    const user = userEvent.setup()
    await open('/settings?section=preferences', fakes())
    const column = screen.getByTestId('settings-section-preferences').parentElement
    expect(column).not.toHaveClass('[&_*]:scroll-mb-36')
    await user.type(screen.getByLabelText('preferences field'), 'x')
    expect(column).toHaveClass('[&_*]:scroll-mb-36')
  })

  it('names what failed, keeps it dirty, and saves only that on the next Save', async () => {
    const user = userEvent.setup()
    const f = fakes()
    f.notifications.save.mockRejectedValueOnce(new Error('nope'))
    await open('/settings?section=preferences', f)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await user.type(await screen.findByLabelText('notifications field'), 'y')

    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save Notifications. Try again.")
    expect(f.preferences.save).toHaveBeenCalledTimes(1)
    expect(f.notifications.save).toHaveBeenCalledTimes(1)

    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByRole('status')
    expect(screen.getByRole('status')).toHaveTextContent('Your settings are saved.')
    expect(f.preferences.save).toHaveBeenCalledTimes(1)
    expect(f.notifications.save).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // Seat B M-2: a part that refuses its own draft can't be fixed by trying again.
  it('says what to check when a part refuses its own draft, not "try again"', async () => {
    const user = userEvent.setup()
    const f = fakes()
    f.notifications.save.mockRejectedValueOnce(new DraftRefused('settings.notif.dnd_both'))
    await open('/settings?section=notifications', f)
    await user.type(screen.getByLabelText('notifications field'), 'y')
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Check Notifications: Set both times, or clear both.')
    expect(screen.getByRole('alert')).not.toHaveTextContent('Try again')
  })

  // Seat B M-1: the bar's own park would put focus on the whole form column.
  it('gives Dismiss\'s focus to the active card heading', async () => {
    const user = userEvent.setup()
    await open('/settings?section=preferences', fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByTestId('unsaved-save'))
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.getByRole('heading', { level: 2, name: 'preferences card' })).toHaveFocus()
  })

  it('discards every section and puts focus on the active card heading', async () => {
    const user = userEvent.setup()
    const f = fakes()
    await open('/settings?section=preferences', f)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await user.type(await screen.findByLabelText('notifications field'), 'y')

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(f.preferences.discard).toHaveBeenCalledTimes(1)
    expect(f.notifications.discard).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { level: 2, name: 'notifications card' })).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations with the bar open (%s)', async (mode) => {
    const user = userEvent.setup()
    const sections = mapOf(fakes())
    const router = await renderRouteAt({
      routePath: '/settings',
      routeOptions: {
        component: () => inMode(<SettingsPageView sections={sectionsOf(sections)} />, mode),
        validateSearch: validateSettingsSearch,
      },
      path: '/settings?section=preferences',
    })
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await expectNoAxeViolations(document.body)
    router.unmountTree()
  })
})

describe('<SettingsPageView> hash', () => {
  // The frame's own calls. The router also scrolls to a hash, with `true`, once a navigation resolves:
  // that finds nothing yet when a section mounts late, and is a no-op on a hidden element.
  const scrolled = () => {
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView')
    return () =>
      spy.mock.calls.flatMap((args, i) =>
        typeof args[0] === 'object' ? [(spy.mock.instances[i] as unknown as Element).id] : [],
      )
  }

  it('scrolls an element of the active section into view', async () => {
    const ids = scrolled()
    await open('/settings?section=security#recovery-codes', fakes())
    await waitFor(() => expect(ids()).toContain('recovery-codes'))
  })

  it('scrolls when an in-page move lands on a hash in a section not visited yet', async () => {
    const ids = scrolled()
    const router = await open('/settings?section=profile', fakes())
    await act(async () => {
      void router.navigate({ to: '/settings', search: { section: 'security' }, hash: 'recovery-codes' } as never)
    })
    await waitFor(() => expect(ids()).toContain('recovery-codes'))
  })

  it('ignores an id outside the active section', async () => {
    const ids = scrolled()
    const f = fakes()
    const router = await open('/settings?section=security', f)
    await act(async () => {
      void router.navigate({ to: '/settings', search: { section: 'profile' }, hash: 'recovery-codes' } as never)
    })
    await waitFor(() => expect(screen.getByText('profile card')).toBeVisible())
    expect(ids()).not.toContain('recovery-codes')
  })

  it('treats the hash as an id, never as a selector', async () => {
    const query = vi.spyOn(document, 'querySelector')
    await open('/settings?section=security#a%22%5D,b', fakes())
    expect(screen.getByText('security card')).toBeVisible()
    expect(query.mock.calls.flat().join()).not.toContain('a"')
  })
})
