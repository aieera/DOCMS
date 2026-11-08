// The codes exist only in the dialog, and the server has already acted (PF-3): MFA is on, or the old
// codes are dead. So nothing but Finish may take the dialog away: not X, Escape or an outside press,
// and not the browser's Back, which would unmount it from under the user.
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserHistory, createMemoryHistory, type RouterHistory } from '@tanstack/react-router'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt } from '@/routes/__tests__/-renderRoute'
import { useAuthStore } from '@/store/authStore'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { fakeSection, sectionsOf } from './fakeSections'
import {
  codeField, finishButton, held, mfaInStore, mockTotpServer, openSecurity, reachNewCodes, reachSetupCodes, savedBox,
  settle, signIn, signOutOfStore, turnOnButton, twoStepSwitch,
} from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

const codes = () => screen.queryByTestId('recovery-codes-list')

async function refusesEveryDismissal(user: ReturnType<typeof userEvent.setup>) {
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  await user.keyboard('{Escape}')
  fireEvent.pointerDown(document.body)
  await settle()
  expect(codes()).toBeInTheDocument()
}

beforeEach(() => vi.clearAllMocks())
afterEach(signOutOfStore)

describe('a press outside the codes step', () => {
  it('closes set-up on its first step, so the check below means something', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('does nothing on the codes step of set-up, ticked or not', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity()
    await reachSetupCodes(user)
    await refusesEveryDismissal(user)
    await user.click(savedBox())
    await refusesEveryDismissal(user)
  })

  it('does nothing on the codes step of "Get new codes"', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await openSecurity({ mfa: true })
    await reachNewCodes(user)
    await refusesEveryDismissal(user)
  })
})

describe('leaving the page from the codes step', () => {
  let history: RouterHistory

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    history = createBrowserHistory()
  })

  afterEach(() => {
    history.destroy()
    window.history.replaceState(null, '', '/')
  })

  // A real entry behind /settings, so that Back has somewhere to go.
  async function arrive(mfa: boolean) {
    const router = await openSecurity({ mfa, history, path: '/' })
    await act(async () => {
      // Not awaited: the router's promise waits for a render that this `act` is holding back.
      void router.navigate({ to: '/settings', search: { section: 'security' } } as never)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await screen.findByRole('switch', { name: 'Two-step verification' })
    return router
  }

  const pressBack = () =>
    act(async () => {
      window.history.back()
      await new Promise((resolve) => setTimeout(resolve, 60))
    })

  it('refuses the browser Back on set-up: the codes stay, and so does the page', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const router = await arrive(false)
    await reachSetupCodes(user)
    await pressBack()
    expect(codes()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    expect(screen.queryByText('dashboard')).toBeNull()
  })

  it('refuses the browser Back on "Get new codes"', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const router = await arrive(true)
    await reachNewCodes(user)
    await pressBack()
    expect(codes()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
  })

  it('lets Back through on the first step, where nothing has happened yet', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await arrive(false)
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    await pressBack()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
  })

  it('lets Back through after Finish', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await arrive(false)
    await reachSetupCodes(user)
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(codes()).toBeNull())
    await pressBack()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
  })

  it('refuses Back while the confirm is out, or its codes would land on an unmounted dialog', async () => {
    const user = userEvent.setup()
    const { reply, answer } = held()
    mockTotpServer({ confirm: reply })
    await arrive(false)
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
    await pressBack()
    await answer(HttpResponse.json({ mfa_enabled: true }))
    expect(await screen.findByTestId('recovery-codes-list')).toBeInTheDocument()
    expect(mfaInStore()).toBe(true)
  })

  const unloadIsStopped = () => {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  }

  it('prompts on reload or tab close only while the codes are up', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await arrive(false)
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    expect(unloadIsStopped()).toBe(false)
    await user.type(codeField(), '123456')
    await user.click(turnOnButton())
    await screen.findByTestId('recovery-codes-list')
    expect(unloadIsStopped()).toBe(true)
    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(codes()).toBeNull())
    expect(unloadIsStopped()).toBe(false)
  })

  it('stands down once the session is gone, so sign-out and endSession can leave (PF-20)', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await arrive(false)
    await reachSetupCodes(user)
    act(() => useAuthStore.setState({ isAuthenticated: false }))
    expect(unloadIsStopped()).toBe(false)
    await pressBack()
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
  })
})

describe('a navigation from inside the app', () => {
  it('is refused on the codes step too, and the blocker goes when the step does', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const history = createMemoryHistory({ initialEntries: ['/settings?section=security'] })
    const router = await openSecurity({ history })
    await reachSetupCodes(user)
    await act(async () => {
      void router.navigate({ to: '/' })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(codes()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')

    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(codes()).toBeNull())
    await act(async () => {
      void router.navigate({ to: '/' })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(await screen.findByText('dashboard')).toBeInTheDocument()
  })
})

describe('with a draft on another section', () => {
  it('does not offer a Leave that could not leave, and the draft is there after Finish', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    signIn(false)
    const preferences = fakeSection('preferences')
    const sections = { preferences: preferences.Section, security: SecuritySection }
    const router = await renderRouteAt({
      routePath: '/settings',
      routeOptions: { component: () => <SettingsPageView sections={sectionsOf(sections)} />, validateSearch: validateSettingsSearch },
      path: '/settings?section=preferences',
    })
    await user.type(screen.getByLabelText('preferences field'), 'x')
    await user.click(screen.getByRole('link', { name: 'Security' }))
    await screen.findByRole('switch', { name: 'Two-step verification' })
    await reachSetupCodes(user)

    const tryToLeave = () =>
      act(async () => {
        void router.navigate({ to: '/' })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
    await tryToLeave()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(codes()).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')

    await user.click(savedBox())
    await user.click(finishButton())
    await waitFor(() => expect(codes()).toBeNull())
    expect(preferences.discard).not.toHaveBeenCalled()
    await tryToLeave()
    expect(await screen.findByRole('alertdialog', { name: 'Leave without saving?' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    await user.click(screen.getByRole('button', { name: 'Stay' }))
    await user.click(screen.getByRole('link', { name: 'Preferences' }))
    expect(await screen.findByLabelText('preferences field')).toHaveValue('x')
  })
})
