// Focus after a dialog closes when its opener cannot take it (the global rule: never `<body>`). Back
// can change the section behind an open dialog, and the opener then sits under `hidden`. jsdom has no
// layout, so `focus()` on a hidden element is made a no-op here, as it is in a browser; preflight 8.4's
// browser check covers the real thing.
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { renderRouteAt, type RoutedTest } from '@/routes/__tests__/-renderRoute'
import { authBody } from '@/test/authFixtures'

import { SecuritySection } from '../SecuritySection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { fakeSection, sectionsOf } from './fakeSections'
import { codeField, mockTotpServer, reachNewCodesForm, signIn, signOutOfStore, twoStepSwitch } from './securityFixtures'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,x') } }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }, Toaster: () => null }))

function open(mfa: boolean) {
  signIn(mfa)
  const sections = { notifications: fakeSection('notifications').Section, security: SecuritySection }
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: { component: () => <SettingsPageView sections={sectionsOf(sections)} />, validateSearch: validateSettingsSearch },
    path: '/settings?section=security',
  })
}

/**
 * Back, in effect: the section changes behind the open dialog. The frame refuses that while an
 * overlay is open (useOverlaySectionGuard, SettingsOverlayBack.test.tsx), so this goes past its
 * blocker: the fallback is for whatever else takes an opener away.
 */
const changeSection = (router: RoutedTest) =>
  act(async () => {
    void router.navigate({ to: '/settings', search: { section: 'notifications' }, ignoreBlocker: true } as never)
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

const heading = () => screen.getByRole('heading', { level: 2, name: 'notifications card', hidden: true })

beforeEach(() => {
  const focus = HTMLElement.prototype.focus
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (!this.closest('[hidden]')) focus.call(this, options)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  signOutOfStore()
})

describe('when the opener is under a hidden section', () => {
  it('lands on the heading of the section on screen after set-up closes', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const router = await open(false)
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    await changeSection(router)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(heading()).toHaveFocus())
  })

  it('lands there after turn-off closes', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const router = await open(true)
    await user.click(twoStepSwitch())
    await screen.findByRole('alertdialog')
    await changeSection(router)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(heading()).toHaveFocus())
  })

  it('lands there after "Get new codes" closes, when the switch beside it is hidden too', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    const router = await open(true)
    await reachNewCodesForm(user)
    await changeSection(router)
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(heading()).toHaveFocus())
  })
})

describe('when the opener is on screen', () => {
  it('goes back to it', async () => {
    const user = userEvent.setup()
    mockTotpServer()
    await open(false)
    await user.click(twoStepSwitch())
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(twoStepSwitch()).toHaveFocus())
  })

  it('takes the switch when the opener went with its row', async () => {
    const user = userEvent.setup()
    mockTotpServer({ regenerate: () => HttpResponse.json(authBody.mfaNotOn, { status: 409 }) })
    await open(true)
    await user.type(await reachNewCodesForm(user), '123456')
    await user.click(screen.getByRole('button', { name: 'Get new codes' }))
    await screen.findByRole('alert')
    expect(codeField()).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(twoStepSwitch()).toHaveFocus())
  })
})
