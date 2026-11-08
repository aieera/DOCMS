// The Preferences language when something else changes it: the header's picker, before and during a
// save. The rest of the section is PreferencesSection.test.tsx.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { updateLocale } from '@/api/auth'
import { setDateFormatPref } from '@/lib/dateFormatPref'
import { useAuthStore } from '@/store/authStore'

import { deferred } from './fakeSections'
import { PreferencesPage } from './preferencesFixtures'
import { bar, choose, language } from './preferencesQueries'

const theme = vi.hoisted(() => ({ mode: 'light', setMode: vi.fn() }))
vi.mock('@/components/layout/theme-provider', () => ({
  useTheme: () => ({ mode: theme.mode, resolved: 'light', setMode: theme.setMode }),
}))
vi.mock('@/api/auth', () => ({ updateLocale: vi.fn() }))
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  visibleLocales: () => ['en', 'ar'],
  applyDocumentDir: vi.fn(),
}))
vi.mock('@/lib/dateFormatPref', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/dateFormatPref')>()
  return { ...real, setDateFormatPref: vi.fn(real.setDateFormatPref) }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 27, 14, 5))
  vi.clearAllMocks()
  theme.mode = 'light'
  window.localStorage.clear()
  useAuthStore.setState({
    user: { id: 'u-1', email: 'a@x.test', role: 'owner', tenant_id: 't-1', locale: 'en' } as never,
    isAuthenticated: true,
  })
})

afterEach(async () => {
  vi.useRealTimers()
  setDateFormatPref('auto')
  useAuthStore.setState({ user: null, isAuthenticated: false })
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('PreferencesSection: the language changes elsewhere', () => {
  it('follows the header picker while nothing is unsaved', async () => {
    render(<PreferencesPage />)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    expect(language()).toHaveTextContent('العربية')
    expect(bar()).toBeNull()
  })

  it('counts an unsaved choice of that language as saved', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await choose(user, language(), 'العربية (Arabic)')
    expect(bar()).not.toBeNull()
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await waitFor(() => expect(bar()).toBeNull())
  })

  // The header's picker while the language PUT is out: the section follows it at once, and when the
  // PUT lands the page is saved in that language, with nothing left over to save.
  it('a flip of the header picker during a save ends saved, in that language, after one PUT', async () => {
    const user = userEvent.setup()
    const running = deferred()
    vi.mocked(updateLocale).mockReturnValueOnce(running.promise)
    render(<PreferencesPage />)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await act(async () => running.resolve())
    await screen.findByText('Your settings are saved.')
    expect(updateLocale).toHaveBeenCalledTimes(1)
    expect(language()).toHaveTextContent('العربية')
    expect(useAuthStore.getState().user?.locale).toBe('ar')
    expect(screen.queryByTestId('unsaved-save')).toBeNull()
  })
})
