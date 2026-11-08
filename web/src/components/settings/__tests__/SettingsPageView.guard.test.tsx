// The leave guard and where focus lands when a section or the dialog goes away (PF-20).
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserHistory, createMemoryHistory, type RouterHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt, type RoutedTest } from '@/routes/__tests__/-renderRoute'
import { useAuthStore } from '@/store/authStore'

import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { fakeSection, sectionsOf } from './fakeSections'

function fakes() {
  return { preferences: fakeSection('preferences'), notifications: fakeSection('notifications') }
}

function open(f: ReturnType<typeof fakes>, path = '/settings?section=preferences', history?: RouterHistory) {
  const sections = { preferences: f.preferences.Section, notifications: f.notifications.Section }
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: { component: () => <SettingsPageView sections={sectionsOf(sections)} />, validateSearch: validateSettingsSearch },
    path,
    history,
  })
}

const dialog = () => screen.queryByRole('alertdialog', { name: 'Leave without saving?' })

const tick = () => new Promise((resolve) => setTimeout(resolve, 20))

// The blocker answers a tick after the navigation starts, and the dialog opens on that answer.
//
// The field the user typed in is let go first, inside this act. user-event fires its pending `change`
// when a typed-in field loses focus, through a nested act. If the dialog took the focus, that would
// happen in the dialog's own commit, after this act has left its scope: the nested act then ends
// React's act queue there, and the rest of the commit (FocusScope, Presence, DismissableLayer) runs
// outside act, with a warning for each. A user pressing a link lets go of the field the same way.
const tryToLeave = (router: RoutedTest) =>
  act(async () => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    void router.navigate({ to: '/' })
    await tick()
  })

// Stay and Leave resolve the blocker, which closes the dialog a tick later.
const answer = (name: 'Stay' | 'Leave') =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
    await tick()
  })

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true })
})

afterEach(() => {
  useAuthStore.setState({ isAuthenticated: false })
})

describe('<SettingsPageView> leave guard', () => {
  it('asks before leaving with a draft, and Stay keeps the page and the draft', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')

    await tryToLeave(router)
    expect(await screen.findByRole('alertdialog', { name: 'Leave without saving?' })).toHaveAccessibleDescription(
      'Your changes on this page will be lost.',
    )
    await answer('Stay')
    await waitFor(() => expect(dialog()).toBeNull())
    expect(router.state.location.pathname).toBe('/settings')
    expect(screen.getByLabelText('preferences field')).toHaveValue('x')
  })

  it('goes on Leave', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await tryToLeave(router)
    await screen.findByRole('alertdialog')
    await answer('Leave')
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
  })

  it('leaves without asking when nothing is dirty', async () => {
    const router = await open(fakes())
    await tryToLeave(router)
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
  })

  it('never asks on a section change', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await waitFor(() => expect(screen.getByText('notifications card')).toBeVisible())
    expect(dialog()).toBeNull()
    expect(router.state.location.search).toEqual({ section: 'notifications' })
  })

  it('does not ask after a successful save', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByRole('status')
    await tryToLeave(router)
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(dialog()).toBeNull()
  })

  it('still asks after a failed save', async () => {
    const user = userEvent.setup()
    const f = fakes()
    f.preferences.save.mockRejectedValueOnce(new Error('no'))
    const router = await open(f)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByTestId('unsaved-save'))
    await screen.findByRole('alert')
    await tryToLeave(router)
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
  })

  it('never asks once the session is gone (sign-out, endSession)', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    act(() => useAuthStore.setState({ isAuthenticated: false }))
    await tryToLeave(router)
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
    expect(dialog()).toBeNull()
  })

  // Two blockers: this one, and the frame's refusal of a section change under an open overlay.
  it('keeps its blockers for the life of the page, however often the draft changes', async () => {
    const user = userEvent.setup()
    const history = createMemoryHistory({ initialEntries: ['/settings?section=preferences'] })
    const block = vi.spyOn(history, 'block')
    await open(fakes(), undefined, history)
    expect(block).toHaveBeenCalledTimes(2)
    const field = screen.getByLabelText('preferences field')
    await user.type(field, 'abc')
    await user.clear(field)
    await user.type(field, 'd')
    expect(block).toHaveBeenCalledTimes(2)
  })
})

describe('<SettingsPageView> beforeunload', () => {
  let history: RouterHistory

  beforeEach(() => {
    window.history.replaceState(null, '', '/settings?section=preferences')
    history = createBrowserHistory()
  })

  afterEach(() => {
    history.destroy()
    window.history.replaceState(null, '', '/')
  })

  const unloadIsStopped = () => {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  }

  it('prompts only while there is a draft', async () => {
    const user = userEvent.setup()
    await open(fakes(), undefined, history)
    expect(unloadIsStopped()).toBe(false)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    expect(unloadIsStopped()).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(unloadIsStopped()).toBe(false)
  })

  it('does not prompt on the hard navigation that follows sign-out (H-25)', async () => {
    const user = userEvent.setup()
    await open(fakes(), undefined, history)
    await user.type(screen.getByLabelText('preferences field'), 'x')
    act(() => useAuthStore.setState({ isAuthenticated: false }))
    expect(unloadIsStopped()).toBe(false)
  })
})

describe('<SettingsPageView> focus', () => {
  it('moves focus to the new section heading when the section holding it is hidden', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.click(screen.getByRole('link', { name: 'Notifications' }))
    await user.click(await screen.findByLabelText('notifications field'))
    await act(async () => {
      router.history.back()
    })
    await waitFor(() => expect(screen.getByText('preferences card')).toBeVisible())
    expect(screen.getByRole('heading', { level: 2, name: 'preferences card' })).toHaveFocus()
  })

  it('leaves focus on the section link it was on', async () => {
    const user = userEvent.setup()
    await open(fakes())
    const link = screen.getByRole('link', { name: 'Notifications' })
    await user.click(link)
    await waitFor(() => expect(screen.getByText('notifications card')).toBeVisible())
    expect(link).toHaveFocus()
  })

  it('puts focus on the section heading when Stay has nothing to return to', async () => {
    const user = userEvent.setup()
    const router = await open(fakes())
    await user.type(screen.getByLabelText('preferences field'), 'x')
    act(() => (document.activeElement as HTMLElement).blur())
    await tryToLeave(router)
    await screen.findByRole('alertdialog')
    await answer('Stay')
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'preferences card' })).toHaveFocus())
  })
})
