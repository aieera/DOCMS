// An event the catalogue has no row for: `EVENT_TYPES` may grow before its copy lands (a 12th event,
// signature.completed, is coming from another branch). A row must read, and never show a raw key.
import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/store/authStore'

import { fakeNotifications, openNotifications } from './notificationsFixtures'

vi.mock('@/api/notification-prefs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/notification-prefs')>()
  return { ...actual, EVENT_TYPES: [...actual.EVENT_TYPES, 'signature.not_in_the_catalogue'] }
})

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true })
  fakeNotifications()
})

describe('an event with no catalogue row', () => {
  it('reads as words in every card, with no description, and no raw key', async () => {
    await openNotifications()
    const email = await screen.findByTestId('prefs-cell-signature.not_in_the_catalogue-email')
    expect(email).toHaveAccessibleName('Signature not in the catalogue by email')
    expect(screen.getByTestId('prefs-cell-signature.not_in_the_catalogue-slack')).toHaveAccessibleName(
      'Signature not in the catalogue on Slack',
    )
    const row = email.closest('.grid') as HTMLElement
    expect(within(row).getByText('Signature not in the catalogue').nextElementSibling).toBeNull()
    expect(document.body.textContent).not.toContain('settings.notif')
    expect(document.body.textContent).not.toContain('signature.not_in_the_catalogue')
  })
})
