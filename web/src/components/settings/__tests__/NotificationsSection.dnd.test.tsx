// Saving the Do not disturb window through the frame's bar: the second part of the section, which
// shares the section's name in the save error with the matrix (.save.test.tsx).
import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/store/authStore'

import { deferred } from './fakeSections'
import {
  SAVE_ERROR,
  bar,
  cell,
  fakeNotifications,
  openLoaded,
  refocusWindow,
  saved,
  serverDnd,
} from './notificationsFixtures'

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true })
})

afterEach(async () => {
  useAuthStore.setState({ isAuthenticated: false })
  focusManager.setFocused(undefined)
  vi.restoreAllMocks()
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('the do-not-disturb part', () => {
  it('saves both times and the zone', async () => {
    const api = fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.type(screen.getByTestId('dnd-end'), '07:00')
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.dndPuts).toEqual([
      { start: '22:00', end: '07:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    ])
    expect(await screen.findByTestId('dnd-clear')).toBeInTheDocument()
  })

  it('sends the browser zone for a cleared zone field: the server would say UTC', async () => {
    const api = fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.type(screen.getByTestId('dnd-end'), '07:00')
    await user.clear(screen.getByTestId('dnd-tz'))
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.dndPuts[0].timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(screen.getByTestId('dnd-tz')).toHaveValue(Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(bar()).toBeNull()
  })

  it('with one time only, says so at the field and in the bar, and sends nothing', async () => {
    const api = fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByText('Set both times, or clear both.')).toBeInTheDocument()
    // The reason reaches the bar too, which another section may be showing (seat B M-2).
    expect(await screen.findByText('Check Notifications: Set both times, or clear both.')).toBeInTheDocument()
    expect(screen.queryByText(SAVE_ERROR)).toBeNull()
    expect(screen.getByTestId('dnd-end')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByTestId('dnd-end')).toHaveAccessibleDescription('Set both times, or clear both.')
    expect(api.dndPuts).toEqual([])
    await user.type(screen.getByTestId('dnd-end'), '07:00')
    expect(screen.queryByText('Set both times, or clear both.')).toBeNull()
  })

  it('when both parts fail, says what to check, then names the section once for what failed', async () => {
    const api = fakeNotifications()
    api.fail.add('matrix')
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByText(`Check Notifications: Set both times, or clear both. ${SAVE_ERROR}`)).toBeInTheDocument()
  })

  it('matrix PUT ok and DND PUT 500: a second Save sends only the DND PUT', async () => {
    const api = fakeNotifications()
    api.fail.add('dnd-put')
    const toastError = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.type(screen.getByTestId('dnd-end'), '07:00')
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument()
    expect(api.matrixPuts).toHaveLength(1)
    expect(api.dndPuts).toHaveLength(1)
    expect(toastError).not.toHaveBeenCalled()

    api.fail.clear()
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.matrixPuts).toHaveLength(1)
    expect(api.dndPuts).toHaveLength(2)
  })

  it('both times cleared on a saved window deletes it', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-start'))
    await user.clear(screen.getByTestId('dnd-end'))
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.dndDeletes).toBe(1)
    expect(api.dndPuts).toEqual([])
    expect(screen.queryByTestId('dnd-clear')).toBeNull()
  })

  it('a zone typed with no window saved is no draft: the server holds no zone', async () => {
    fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-tz'))
    await user.type(screen.getByTestId('dnd-tz'), 'Europe/Paris')
    expect(bar()).toBeNull()
  })

  it('an edit made during the save survives', async () => {
    const api = fakeNotifications()
    const gate = deferred()
    api.hold['dnd-put'] = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.type(screen.getByTestId('dnd-start'), '22:00')
    await user.type(screen.getByTestId('dnd-end'), '07:00')
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.dndPuts).toHaveLength(1))
    await user.clear(screen.getByTestId('dnd-end'))
    await user.type(screen.getByTestId('dnd-end'), '06:30')
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    expect(screen.getByTestId('dnd-end')).toHaveValue('06:30')
    expect(screen.queryByText('Your settings are saved.')).toBeNull()
  })

  it('a refetch leaves a dirty window alone', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-end'))
    await user.type(screen.getByTestId('dnd-end'), '06:30')
    api.dnd = serverDnd('20:00', '05:00')
    refocusWindow()
    await act(async () => new Promise((r) => setTimeout(r, 30)))
    expect(screen.getByTestId('dnd-end')).toHaveValue('06:30')
    expect(screen.getByTestId('dnd-start')).toHaveValue('22:00')
  })

  it('a refetch updates a clean window', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    await openLoaded()
    api.dnd = serverDnd('20:00', '05:00')
    refocusWindow()
    await waitFor(() => expect(screen.getByTestId('dnd-start')).toHaveValue('20:00'))
    expect(screen.getByTestId('dnd-end')).toHaveValue('05:00')
    expect(bar()).toBeNull()
  })

  it('a window held back from a dirty draft lands on Discard', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-end'))
    await user.type(screen.getByTestId('dnd-end'), '06:30')
    api.dnd = serverDnd('20:00', '05:00')
    refocusWindow()
    await act(async () => new Promise((r) => setTimeout(r, 30)))
    expect(screen.getByTestId('dnd-start')).toHaveValue('22:00')
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(bar()).toBeNull()
    await waitFor(() => expect(screen.getByTestId('dnd-start')).toHaveValue('20:00'))
    expect(screen.getByTestId('dnd-end')).toHaveValue('05:00')
  })

  it('Discard puts the window back and clears the field error', async () => {
    fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-end'))
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByText('Set both times, or clear both.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByTestId('dnd-end')).toHaveValue('07:00')
    expect(screen.queryByText('Set both times, or clear both.')).toBeNull()
    expect(bar()).toBeNull()
  })
})
