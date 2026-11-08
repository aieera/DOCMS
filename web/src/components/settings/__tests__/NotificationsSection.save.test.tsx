// Saving the matrix through the frame's bar: the part behind the three matrix cards. The rule behind
// the PUT is in lib/__tests__/notificationMatrix.test.ts, the other part in .dnd.test.tsx.
import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildMatrixSave, cellKey } from '@/lib/notificationMatrix'
import { useAuthStore } from '@/store/authStore'

import { deferred } from './fakeSections'
import {
  SAVE_ERROR,
  bar,
  cell,
  fakeNotifications,
  openLoaded,
  openNotifications,
  refocusWindow,
  saved,
  serverRow,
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

describe('the matrix part', () => {
  it('Save after one toggle PUTs the body from buildMatrixSave, and reads as saved', async () => {
    const loaded = [serverRow('task.overdue', 'email', true, true), serverRow('*', 'slack', false)]
    const api = fakeNotifications({ cells: loaded })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    expect(bar()).toBeInTheDocument()
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    const edits = new Map([[cellKey('comment.mention', 'email'), { is_enabled: true, digest_enabled: false }]])
    expect(api.matrixPuts).toEqual([buildMatrixSave(loaded, edits)])
    expect(bar()).toBeNull()
  })

  it('keeps what it saved on screen', async () => {
    fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'push'))
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(cell('comment.mention', 'push')).toHaveAttribute('aria-checked', 'false')
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
  })

  it('saves a digest box with the cell it belongs to', async () => {
    const api = fakeNotifications({ cells: [serverRow('task.overdue', 'email', true)] })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(screen.getByTestId('prefs-digest-task.overdue-email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.matrixPuts[0]).toEqual([{ ...serverRow('task.overdue', 'email', true), digest_enabled: true }])
  })

  it('reads a switch put back by hand as no draft', async () => {
    fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    expect(bar()).toBeInTheDocument()
    await user.click(cell('comment.mention', 'email'))
    expect(bar()).toBeNull()
  })

  it('a cell put back by hand before the save leaves no draft behind it', async () => {
    fakeNotifications({ cells: [serverRow('comment.mention', 'email', true)] })
    const user = userEvent.setup()
    const tree = await openNotifications()
    await screen.findByTestId('prefs-cell-comment.mention-email')
    await user.click(cell('comment.mention', 'in_app'))
    await user.click(cell('comment.mention', 'in_app'))
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(bar()).toBeNull()
    const shown = () => ['in_app', 'email', 'push'].map((ch) => cell('comment.mention', ch).getAttribute('aria-checked'))
    const beforeReload = shown()
    tree.unmountTree()
    await openLoaded()
    expect(shown()).toEqual(beforeReload)
  })

  it('a cell put back by hand does not outlive a save and bend the next edit', async () => {
    const api = fakeNotifications({ cells: [serverRow('comment.mention', 'email', true)] })
    const gate = deferred()
    api.hold.matrix = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'in_app'))
    await user.click(cell('comment.mention', 'in_app'))
    await user.click(cell('task.overdue', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.matrixPuts).toHaveLength(1))
    // Keeps the draft dirty through the end of the save, so no seed from the server tidies up.
    await user.click(cell('task.completed', 'email'))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    await user.click(cell('comment.mention', 'email'))
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
  })

  it('shows what turning off the last channel does as the user toggles, not after Save', async () => {
    const api = fakeNotifications({ cells: [serverRow('comment.mention', 'email', true)] })
    const user = userEvent.setup()
    await openLoaded()
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'false')
    expect(cell('comment.mention', 'push')).toHaveAttribute('aria-checked', 'false')
    await user.click(cell('comment.mention', 'email'))
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
    expect(cell('comment.mention', 'push')).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    // What came back on is written as rows: the server would apply the default anyway.
    expect(api.matrixPuts[0]).toEqual([
      serverRow('comment.mention', 'email', false),
      { event_type: 'comment.mention', channel: 'in_app', is_enabled: true, digest_enabled: false },
      { event_type: 'comment.mention', channel: 'push', is_enabled: true, digest_enabled: false },
    ])
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
  })

  it('lets a switch that came on with the flip be switched off', async () => {
    const api = fakeNotifications({ cells: [serverRow('comment.mention', 'email', true)] })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(cell('comment.mention', 'in_app'))
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'false')
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.matrixPuts[0]).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: 'in_app', is_enabled: false })]),
    )
  })

  it('a digest box on a cell that came on with the flip leaves the cell on', async () => {
    fakeNotifications({ cells: [serverRow('comment.mention', 'email', true)] })
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('prefs-digest-comment.mention-in_app'))
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('prefs-digest-comment.mention-in_app')).toHaveAttribute('aria-checked', 'true')
  })

  it('an edit made during the save survives, and the bar goes back to dirty', async () => {
    const api = fakeNotifications()
    const gate = deferred()
    api.hold.matrix = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.matrixPuts).toHaveLength(1))
    await user.click(cell('task.overdue', 'email'))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    expect(screen.queryByText('Your settings are saved.')).toBeNull()
    expect(cell('task.overdue', 'email')).toHaveAttribute('aria-checked', 'true')
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'true')

    api.hold = {}
    await user.click(screen.getByTestId('unsaved-save'))
    await saved()
    expect(api.matrixPuts[1].filter((c) => c.channel === 'email' && c.is_enabled).map((c) => c.event_type).sort()).toEqual([
      'comment.mention',
      'task.overdue',
    ])
  })

  it('a cell put back during its own save stays an edit', async () => {
    const api = fakeNotifications()
    const gate = deferred()
    api.hold.matrix = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.matrixPuts).toHaveLength(1))
    await user.click(cell('comment.mention', 'email'))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'false')
  })

  // T13: a cell put back during the save leaves the draft clean against the old rows; a refetch that
  // lands then (another tab changed something) must not reseed it and wipe that put-back.
  it('a refetch during the save leaves a cell put back meanwhile as an edit', async () => {
    const api = fakeNotifications()
    const gate = deferred()
    api.hold.matrix = gate.promise
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    await waitFor(() => expect(api.matrixPuts).toHaveLength(1))
    await user.click(cell('comment.mention', 'email'))
    api.cells = [serverRow('task.overdue', 'sms', true)]
    refocusWindow()
    await act(async () => new Promise((r) => setTimeout(r, 30)))
    await act(async () => gate.resolve())
    await waitFor(() => expect(screen.getByTestId('unsaved-save')).toBeEnabled())
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText('Your settings are saved.')).toBeNull()
  })

  it('a refetch leaves a dirty draft alone', async () => {
    const api = fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    api.cells = [serverRow('task.overdue', 'sms', true)]
    refocusWindow()
    await act(async () => new Promise((r) => setTimeout(r, 30)))
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'true')
    expect(cell('task.overdue', 'sms')).toHaveAttribute('aria-checked', 'false')
    expect(bar()).toBeInTheDocument()
  })

  it('a refetch updates a clean draft, and one that was held back lands on Discard', async () => {
    const api = fakeNotifications()
    const user = userEvent.setup()
    await openLoaded()
    api.cells = [serverRow('task.overdue', 'sms', true)]
    refocusWindow()
    await waitFor(() => expect(cell('task.overdue', 'sms')).toHaveAttribute('aria-checked', 'true'))
    expect(bar()).toBeNull()

    await user.click(cell('comment.mention', 'email'))
    api.cells = [serverRow('task.overdue', 'slack', true)]
    refocusWindow()
    await act(async () => new Promise((r) => setTimeout(r, 30)))
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(bar()).toBeNull()
    await waitFor(() => expect(cell('task.overdue', 'slack')).toHaveAttribute('aria-checked', 'true'))
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'false')
  })

  it('a failed PUT keeps the draft, and is reported once, by the bar', async () => {
    const api = fakeNotifications()
    api.fail.add('matrix')
    const toastError = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await openLoaded()
    await user.click(cell('comment.mention', 'email'))
    await user.click(screen.getByTestId('unsaved-save'))
    expect(await screen.findByText(SAVE_ERROR)).toBeInTheDocument()
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'true')
    expect(toastError).not.toHaveBeenCalled()
  })
})
