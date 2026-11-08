// The two actions of the section that apply at once: Turn off and Cancel snooze. Neither touches the
// draft, each reports its own failure once, and neither leaves focus on <body>.
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/store/authStore'

import { deferred } from './fakeSections'
import { bar, fakeNotifications, openLoaded, serverDnd, serverSnooze } from './notificationsFixtures'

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

describe('Turn off', () => {
  it('deletes at once with no bar, empties the times, and hands focus to From', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('dnd-clear'))
    await waitFor(() => expect(api.dndDeletes).toBe(1))
    await waitFor(() => expect(screen.queryByTestId('dnd-clear')).toBeNull())
    expect(bar()).toBeNull()
    expect(screen.getByTestId('dnd-start')).toHaveValue('')
    expect(screen.getByTestId('dnd-end')).toHaveValue('')
    expect(screen.getByTestId('dnd-start')).toHaveFocus()
  })

  it('stays focusable while it runs, and sends one DELETE for a double click', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const gate = deferred()
    api.hold['dnd-delete'] = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    const button = await screen.findByTestId('dnd-clear')
    await user.dblClick(button)
    await waitFor(() => expect(api.dndDeletes).toBe(1))
    expect(button).toBeEnabled()
    expect(button).toHaveFocus()
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.queryByTestId('dnd-clear')).toBeNull())
    expect(api.dndDeletes).toBe(1)
  })

  // Seat B M-3: settled first, the DELETE would be undone by the PUT's answer, leaving the card wrong.
  it('waits out a save of the window: a press while the PUT is out sends no DELETE', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const gate = deferred()
    api.hold['dnd-put'] = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-end'))
    await user.type(screen.getByTestId('dnd-end'), '06:00')
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.dndPuts).toHaveLength(1))
    await user.click(screen.getByTestId('dnd-clear'))
    expect(api.dndDeletes).toBe(0)
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('dnd-end')).toHaveValue('06:00'))
    expect(api.dndDeletes).toBe(0)
  })

  it('drops a draft of the same window with it', async () => {
    fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    const user = userEvent.setup()
    await openLoaded()
    await user.clear(screen.getByTestId('dnd-end'))
    expect(bar()).toBeInTheDocument()
    await user.click(screen.getByTestId('dnd-clear'))
    await waitFor(() => expect(bar()).toBeNull())
    expect(screen.getByTestId('dnd-start')).toHaveValue('')
  })

  it('reports a failure once and keeps the window', async () => {
    const api = fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    api.fail.add('dnd-delete')
    const toastError = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('dnd-clear'))
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError.mock.calls[0][0]).toBe("Couldn't turn off Do not disturb.")
    expect(screen.getByTestId('dnd-start')).toHaveValue('22:00')
    expect(screen.getByTestId('dnd-clear')).toHaveFocus()
    expect(bar()).toBeNull()
  })
})

describe('Cancel snooze', () => {
  const three = () => [serverSnooze('s-1', 'comment.mention'), serverSnooze('s-2', 'task.overdue'), serverSnooze('s-3', '*')]

  it('deletes at once with no bar, and the row goes', async () => {
    const api = fakeNotifications({ snoozes: three() })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('snooze-cancel-s-2'))
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-2')).toBeNull())
    expect(api.snoozeDeletes).toEqual(['s-2'])
    expect(bar()).toBeNull()
  })

  it('hands focus to the next row, then the one before, then the heading', async () => {
    fakeNotifications({ snoozes: three() })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('snooze-cancel-s-2'))
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-2')).toBeNull())
    expect(screen.getByTestId('snooze-cancel-s-3')).toHaveFocus()

    await user.click(screen.getByTestId('snooze-cancel-s-3'))
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-3')).toBeNull())
    expect(screen.getByTestId('snooze-cancel-s-1')).toHaveFocus()

    await user.click(screen.getByTestId('snooze-cancel-s-1'))
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-1')).toBeNull())
    expect(screen.getByRole('heading', { level: 2, name: 'Snoozed' })).toHaveFocus()
  })

  it('leaves focus alone when it has moved on', async () => {
    const api = fakeNotifications({ snoozes: three() })
    const gate = deferred()
    api.hold['snooze-delete'] = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('snooze-cancel-s-2'))
    await waitFor(() => expect(api.snoozeDeletes).toHaveLength(1))
    await user.click(screen.getByTestId('dnd-start'))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-2')).toBeNull())
    expect(screen.getByTestId('dnd-start')).toHaveFocus()
  })

  it('reports a failure once and keeps the row', async () => {
    const api = fakeNotifications({ snoozes: three() })
    api.fail.add('snooze-delete')
    const toastError = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await openLoaded()
    await user.click(await screen.findByTestId('snooze-cancel-s-1'))
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
    expect(toastError.mock.calls[0][0]).toBe("Couldn't cancel the snooze.")
    expect(screen.getByTestId('snooze-row-s-1')).toBeInTheDocument()
    expect(screen.getByTestId('snooze-cancel-s-1')).toHaveFocus()
  })

  it('sends one DELETE for a double click', async () => {
    const api = fakeNotifications({ snoozes: three() })
    const gate = deferred()
    api.hold['snooze-delete'] = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.dblClick(await screen.findByTestId('snooze-cancel-s-1'))
    await waitFor(() => expect(api.snoozeDeletes).toHaveLength(1))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.queryByTestId('snooze-row-s-1')).toBeNull())
    expect(api.snoozeDeletes).toEqual(['s-1'])
  })
})
