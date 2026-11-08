// The Preferences section of My settings: the language and date format in the draft, the theme
// outside it. The bar is the real one, driven by the real draft provider.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { updateLocale } from '@/api/auth'
import { applyDocumentDir } from '@/i18n'
import { setDateFormatPref } from '@/lib/dateFormatPref'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { findLiteralText, installPseudoLocale } from '@/test/pseudoLocale'

import { deferred } from './fakeSections'
import { PreferencesPage } from './preferencesFixtures'
import { AUTO, bar, choose, dateFormat, language } from './preferencesQueries'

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

describe('PreferencesSection: what it shows', () => {
  it('is a card with a lead, and rows for language, theme and date format', () => {
    render(<PreferencesPage />)
    expect(screen.getByRole('heading', { name: 'Preferences' })).toBeInTheDocument()
    expect(screen.getByText('Language, appearance and defaults')).toBeInTheDocument()
    expect(language()).toHaveTextContent('English')
    expect(dateFormat()).toHaveTextContent(AUTO)
    expect(screen.getByText('Changes right away on this device')).toBeInTheDocument()
    expect(dateFormat()).toHaveAccessibleDescription('Applies on this device')
    expect(bar()).toBeNull()
  })

  it('names the other language in the UI language: العربية (Arabic), and plain English', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await user.click(language())
    expect(await screen.findByRole('option', { name: 'English' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'العربية (Arabic)' })).toBeInTheDocument()
  })

  it('shows each date format as today reads in it', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await user.click(dateFormat())
    expect(await screen.findByRole('option', { name: AUTO })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^⁦27\/10\/2026⁩$/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^⁦2026-10-27⁩$/ })).toBeInTheDocument()
  })
})

describe('PreferencesSection: the theme', () => {
  it('is a group of three buttons, the stored mode pressed', () => {
    theme.mode = 'system'
    render(<PreferencesPage />)
    const group = screen.getByRole('group', { name: 'Theme' })
    const buttons = within(group).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(['Light', 'Dark', 'Match system'])
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true'])
    expect(buttons[2]).toHaveClass('border-foreground', 'ring-1', 'ring-foreground')
  })

  it('applies at once and never reaches the draft', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await user.click(screen.getByRole('button', { name: 'Dark' }))
    expect(theme.setMode).toHaveBeenCalledWith('dark')
    expect(bar()).toBeNull()
  })
})

describe('PreferencesSection: the draft', () => {
  it('saves the date format on the device and reaches saved', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await choose(user, dateFormat(), /^⁦2026-10-27⁩$/)
    expect(bar()).not.toBeNull()
    expect(setDateFormatPref).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByText('Your settings are saved.')
    expect(setDateFormatPref).toHaveBeenCalledWith('iso')
    expect(updateLocale).not.toHaveBeenCalled()
    expect(window.localStorage.getItem('sedoc.dateFormat')).toBe('iso')
  })

  it('saves the language on the server before it changes it on screen', async () => {
    const user = userEvent.setup()
    const change = vi.spyOn(i18n, 'changeLanguage')
    render(<PreferencesPage />)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByText('Your settings are saved.')

    expect(updateLocale).toHaveBeenCalledWith('ar', { suppressErrorToast: true })
    expect(change).toHaveBeenCalledWith('ar')
    expect(vi.mocked(updateLocale).mock.invocationCallOrder[0]).toBeLessThan(change.mock.invocationCallOrder[0])
    expect(applyDocumentDir).toHaveBeenCalledWith('ar')
    expect(useAuthStore.getState().user?.locale).toBe('ar')
    change.mockRestore()
  })

  it('keeps the draft when the server refuses the language, and changes nothing on screen', async () => {
    const user = userEvent.setup()
    const change = vi.spyOn(i18n, 'changeLanguage')
    vi.mocked(updateLocale).mockRejectedValueOnce(new Error('503'))
    render(<PreferencesPage />)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))

    expect(await screen.findByText("Couldn't save Preferences. Try again.")).toBeInTheDocument()
    expect(bar()).not.toBeNull()
    expect(change).not.toHaveBeenCalled()
    expect(applyDocumentDir).not.toHaveBeenCalled()
    expect(useAuthStore.getState().user?.locale).toBe('en')
    expect(language()).toHaveTextContent('العربية')
    change.mockRestore()
  })

  it('after a refused language, Discard shows the date format the device already has', async () => {
    const user = userEvent.setup()
    vi.mocked(updateLocale).mockRejectedValueOnce(new Error('503'))
    render(<PreferencesPage />)
    await choose(user, dateFormat(), /^⁦2026-10-27⁩$/)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByText("Couldn't save Preferences. Try again.")
    expect(setDateFormatPref).toHaveBeenCalledTimes(1)
    expect(setDateFormatPref).toHaveBeenCalledWith('iso')

    // Only the language is still unsaved.
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(language()).toHaveTextContent('English')
    expect(dateFormat()).toHaveTextContent('2026-10-27')
    await waitFor(() => expect(bar()).toBeNull())
  })

  it('after a refused language, a retry repeats the language only', async () => {
    const user = userEvent.setup()
    vi.mocked(updateLocale).mockRejectedValueOnce(new Error('503'))
    render(<PreferencesPage />)
    await choose(user, dateFormat(), /^⁦27\/10\/2026⁩$/)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByText("Couldn't save Preferences. Try again.")

    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByText('Your settings are saved.')
    expect(updateLocale).toHaveBeenCalledTimes(2)
    expect(setDateFormatPref).toHaveBeenCalledTimes(1)
  })

  it('Discard puts both back and leaves the theme alone', async () => {
    const user = userEvent.setup()
    render(<PreferencesPage />)
    await choose(user, dateFormat(), /^⁦2026-10-27⁩$/)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(language()).toHaveTextContent('English')
    expect(dateFormat()).toHaveTextContent(AUTO)
    expect(setDateFormatPref).not.toHaveBeenCalled()
    expect(theme.setMode).not.toHaveBeenCalled()
  })

  it('an edit made while a save runs is still unsaved when it ends', async () => {
    const user = userEvent.setup()
    const running = deferred()
    vi.mocked(updateLocale).mockReturnValueOnce(running.promise)
    render(<PreferencesPage />)
    await choose(user, language(), 'العربية (Arabic)')
    await user.click(screen.getByTestId('unsaved-save'))
    await choose(user, dateFormat(), /^⁦27\/10\/2026⁩$/)
    await act(async () => running.resolve())

    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    expect(bar()).not.toBeNull()
    expect(screen.queryByText('Your settings are saved.')).toBeNull()
  })
})

describe('PreferencesSection: accessibility and text', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<PreferencesPage />, mode))
    await expectNoAxeViolations(container)
  })

  it('has no English text typed into it', async () => {
    await installPseudoLocale()
    const { container } = render(<PreferencesPage />)
    expect(
      findLiteralText(container, [
        // The date examples are data, wrapped LRI...PDI by the formatter.
        /^⁦?(\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})⁩?$/,
        // A language in its own script, with its name in the UI language.
        /^(English|العربية)( \(.+\))?$/,
      ]),
    ).toEqual([])
  })
})
