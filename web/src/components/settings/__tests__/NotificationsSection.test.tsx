// What the Notifications section shows. Saving is in NotificationsSection.save.test.tsx, the actions
// that apply at once are in NotificationsSection.actions.test.tsx, a failed read and axe in
// NotificationsSection.states.test.tsx.
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { formatDateTime } from '@/lib/formatters'
import { useAuthStore } from '@/store/authStore'

import arCommon from '../../../../public/locales/ar/common.json'
import {
  FIXTURE_ZONE,
  SNOOZE_UNTIL,
  cell,
  fakeNotifications,
  openLoaded,
  serverDnd,
  serverRow,
  serverSnooze,
} from './notificationsFixtures'

const digest = (event: string, channel: string) => screen.getByTestId(`prefs-digest-${event}-${channel}`)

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

describe('Notifications card', () => {
  beforeEach(() => void fakeNotifications())

  it('lists the events in canvas order', async () => {
    await openLoaded()
    const section = screen.getByTestId('prefs-matrix-section')
    const names = within(section)
      .getAllByRole('switch', { name: /in SeDoc$/ })
      .map((s) => s.getAttribute('aria-label')?.replace(/ in SeDoc$/, ''))
    expect(names.filter((n) => !['Signature completed', 'Signature cancelled'].includes(n ?? ''))).toEqual([
      'Mentions in comments',
      'Replies to my comments',
      'Mentions in tasks',
      'Tasks assigned to me',
      'Task due soon',
      'Task overdue',
      'Task completed',
      'Approval requests',
      'Signature requests',
      'Shared with me',
      'New versions',
    ])
  })

  it('heads the card and the columns, and gives each event its description', async () => {
    await openLoaded()
    const section = screen.getByTestId('prefs-matrix-section')
    expect(within(section).getByRole('heading', { level: 2, name: 'Notifications' })).toBeInTheDocument()
    expect(within(section).getByText('Choose what reaches you, and where')).toBeInTheDocument()
    ;['Event', 'In SeDoc', 'Email'].forEach((text) => expect(within(section).getByText(text)).toBeInTheDocument())
    expect(within(section).getByText('Mentions in comments')).toBeInTheDocument()
    expect(within(section).getByText('When someone mentions you in a comment')).toBeInTheDocument()
    expect(within(section).getByText('When a document you work on gets a new version')).toBeInTheDocument()
  })

  it('names a switch for its event and channel, under the kept test id', async () => {
    await openLoaded()
    const email = screen.getByRole('switch', { name: 'Mentions in comments by email' })
    expect(email).toBe(cell('comment.mention', 'email'))
    expect(screen.getByRole('switch', { name: 'Mentions in comments in SeDoc' })).toBe(cell('comment.mention', 'in_app'))
  })

  it('shows the server default with no rows', async () => {
    await openLoaded()
    expect(cell('comment.mention', 'in_app')).toHaveAttribute('aria-checked', 'true')
    expect(cell('comment.mention', 'email')).toHaveAttribute('aria-checked', 'false')
    expect(cell('comment.mention', 'push')).toHaveAttribute('aria-checked', 'true')
  })

  it('says once, under the card, what the server does with an event with every channel off', async () => {
    await openLoaded()
    const note = 'Anything sent to you also appears in SeDoc. An event with every channel off still arrives in SeDoc and by push.'
    expect(within(screen.getByTestId('prefs-matrix-section')).getAllByText(note)).toHaveLength(1)
  })

  it('leaves out the two events no backend sends yet', async () => {
    await openLoaded()
    expect(screen.queryByText('AI tag suggestions')).toBeNull()
    expect(screen.queryByText('Weekly summary')).toBeNull()
    expect(screen.queryByTestId('prefs-cell-intelligence.tags_suggested-email')).toBeNull()
    expect(screen.queryByTestId('prefs-cell-summary.weekly-email')).toBeNull()
  })
})

describe('Other channels card', () => {
  beforeEach(() => void fakeNotifications())

  it('offers the four other channels in a sideways scroller', async () => {
    await openLoaded()
    const card = screen.getByRole('heading', { level: 2, name: 'Other channels' }).closest('.rounded-xl')!
    const box = within(card as HTMLElement)
    ;['Push', 'Slack', 'Microsoft Teams', 'SMS'].forEach((text) => expect(box.getByText(text)).toBeInTheDocument())
    expect(box.getByText('Delivered only on channels your administrator has connected.')).toBeInTheDocument()
    const slack = screen.getByRole('switch', { name: 'Mentions in comments on Slack' })
    expect(slack).toBe(cell('comment.mention', 'slack'))
    expect(screen.getByRole('switch', { name: 'Mentions in comments on Microsoft Teams' })).toBe(cell('comment.mention', 'teams'))
    expect(slack.closest('.min-w-\\[560px\\]')?.parentElement).toHaveClass('overflow-x-auto')
  })
})

describe('Digests card', () => {
  it('has a box per cell on the six channels, disabled while its cell is off', async () => {
    fakeNotifications({ cells: [serverRow('comment.mention', 'email', true, true)] })
    const user = userEvent.setup()
    await openLoaded()
    const box = screen.getByRole('checkbox', { name: 'Bundle Mentions in comments on Email into a digest' })
    expect(box).toBe(digest('comment.mention', 'email'))
    expect(box).toHaveAttribute('aria-checked', 'true')
    expect(box).toBeEnabled()
    expect(digest('comment.mention', 'slack')).toBeDisabled()
    await user.click(cell('comment.mention', 'slack'))
    expect(digest('comment.mention', 'slack')).toBeEnabled()
    await user.click(cell('comment.mention', 'email'))
    expect(digest('comment.mention', 'email')).toBeDisabled()
  })

  it('names the in-app channel for a sentence, not by its column heading', async () => {
    fakeNotifications()
    await openLoaded()
    expect(digest('comment.mention', 'in_app')).toHaveAccessibleName('Bundle Mentions in comments on SeDoc into a digest')
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    expect(digest('comment.mention', 'in_app').getAttribute('aria-label')).not.toContain('عبر في')
  })

  it('gives every box the 24px target (PF-46)', async () => {
    fakeNotifications()
    await openLoaded()
    expect(digest('task.overdue', 'teams')).toHaveClass('size-6')
  })
})

describe('Do not disturb card', () => {
  it('starts empty, on the browser zone, reading left to right', async () => {
    fakeNotifications()
    await openLoaded()
    const section = await screen.findByTestId('prefs-dnd-section')
    expect(within(section).getByText('Only in-app notifications reach you during these hours.')).toBeInTheDocument()
    expect(await screen.findByLabelText('From')).toBe(screen.getByTestId('dnd-start'))
    expect(screen.getByLabelText('To')).toBe(screen.getByTestId('dnd-end'))
    expect(screen.getByTestId('dnd-start')).toHaveValue('')
    const zone = screen.getByLabelText('Time zone')
    expect(zone).toBe(screen.getByTestId('dnd-tz'))
    expect(zone).toHaveAttribute('dir', 'ltr')
    expect(zone).toHaveValue(Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(screen.queryByTestId('dnd-clear')).toBeNull()
  })

  it('shows a saved window, and offers to turn it off', async () => {
    fakeNotifications({ dnd: serverDnd('22:00', '07:00') })
    await openLoaded()
    expect(await screen.findByTestId('dnd-clear')).toHaveTextContent('Turn off')
    expect(screen.getByTestId('dnd-start')).toHaveValue('22:00')
    expect(screen.getByTestId('dnd-end')).toHaveValue('07:00')
    expect(screen.getByTestId('dnd-tz')).toHaveValue(FIXTURE_ZONE)
  })

  it('suggests the zones the browser knows', async () => {
    fakeNotifications()
    await openLoaded()
    const zone = await screen.findByTestId('dnd-tz')
    const list = document.getElementById(zone.getAttribute('list')!)!
    expect(list.tagName).toBe('DATALIST')
    expect(list.querySelectorAll('option').length).toBeGreaterThan(100)
    expect(list.querySelector('option[value="Asia/Dubai"]')).not.toBeNull()
  })

  it('suggests the browser zone alone on a browser without Intl.supportedValuesOf (PF-9)', async () => {
    fakeNotifications()
    const original = Intl.supportedValuesOf
    Object.defineProperty(Intl, 'supportedValuesOf', { value: undefined, configurable: true, writable: true })
    try {
      await openLoaded()
      const zone = await screen.findByTestId('dnd-tz')
      const options = document.getElementById(zone.getAttribute('list')!)!.querySelectorAll('option')
      expect([...options].map((o) => o.value)).toEqual([Intl.DateTimeFormat().resolvedOptions().timeZone])
    } finally {
      Object.defineProperty(Intl, 'supportedValuesOf', { value: original, configurable: true, writable: true })
    }
  })
})

describe('Snoozed card', () => {
  it('names the event, the end and the reason of each snooze', async () => {
    fakeNotifications({
      snoozes: [
        serverSnooze('s-1', 'comment.mention', 'On leave this week'),
        serverSnooze('s-2', '*'),
        serverSnooze('s-3', 'audit.exported'),
      ],
    })
    await openLoaded()
    const known = await screen.findByTestId('snooze-row-s-1')
    expect(within(known).getByText('Mentions in comments')).toBeInTheDocument()
    expect(within(known).getByText(new RegExp(`^until .*${formatDateTime(SNOOZE_UNTIL)}`))).toBeInTheDocument()
    // An isolate in a <div> of the page's direction: it keeps the column's edge under RTL (seat B M-4).
    const reason = within(known).getByText('On leave this week')
    expect(reason.tagName).toBe('BDI')
    expect(reason.parentElement?.tagName).toBe('DIV')
    expect(within(screen.getByTestId('snooze-row-s-2')).getByText('All events')).toBeInTheDocument()
    expect(within(screen.getByTestId('snooze-row-s-3')).getByText('audit.exported')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByTestId('snooze-cancel-s-2')).toHaveTextContent('Cancel snooze')
    expect(screen.getByTestId('snooze-cancel-s-2')).toHaveAccessibleName('Cancel snooze for \u2068All events\u2069')
  })

  it('points to the inbox when nothing is snoozed', async () => {
    fakeNotifications()
    await openLoaded()
    const section = await screen.findByTestId('prefs-snoozes-section')
    expect(await within(section).findByText(/Nothing is snoozed\. You can snooze an event from your/)).toBeInTheDocument()
    expect(within(section).getByRole('link', { name: 'notifications' })).toHaveAttribute('href', '/notifications')
  })
})
