// A stand-in for the notification service, for the My settings tests. Not a test file: the name keeps
// it out of the test glob. Its JSON is the handler's, field for field (services/notification/internal/
// handler/prefs.go, model/prefs.go), and like the service it keeps what a PUT sends, so a refetch
// after a save reads what was saved. Set `fail` or `hold` to make one write fail or wait.
import { focusManager } from '@tanstack/react-query'
import { act, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'

import type { DND, PrefCell, Snooze } from '@/api/notification-prefs'
import { renderRouteAt, type RoutedTest } from '@/routes/__tests__/-renderRoute'
import { server } from '@/test/mocks/server'

import { NotificationsSection } from '../NotificationsSection'
import { SettingsPageView } from '../SettingsPageView'
import { validateSettingsSearch } from '../settingsSections'
import { sectionsOf } from './fakeSections'

const TENANT = 'aaaaaaaa-aaaa-7aaa-aaaa-aaaaaaaaaaaa'
const USER = '7bb83dcf-82a4-4b22-a212-57dc52c78baf'
const API = '*/api/v1/notifications'

export const FIXTURE_ZONE = 'Asia/Dubai'
export const SNOOZE_UNTIL = '2026-12-01T09:30:00Z'

export function serverRow(event_type: string, channel: PrefCell['channel'], is_enabled: boolean, digest_enabled = false): PrefCell {
  return { tenant_id: TENANT, user_id: USER, channel, event_type, is_enabled, digest_enabled }
}

export function serverDnd(dnd_start: string, dnd_end: string, timezone = FIXTURE_ZONE): DND {
  return { tenant_id: TENANT, user_id: USER, dnd_start, dnd_end, timezone, updated_at: '2026-11-01T08:00:00Z' } as DND
}

export function serverSnooze(id: string, event_type: string, reason?: string): Snooze {
  return {
    id,
    tenant_id: TENANT,
    user_id: USER,
    event_type,
    until_at: SNOOZE_UNTIL,
    ...(reason ? { reason } : {}),
    created_at: '2026-11-01T08:00:00Z',
  } as Snooze
}

type Write = 'matrix' | 'dnd-put' | 'dnd-delete' | 'snooze-delete'

export interface FakeNotifications {
  cells: PrefCell[]
  dnd: DND | null
  snoozes: Snooze[]
  /** Every body `PUT /matrix` got, oldest first. */
  matrixPuts: PrefCell[][]
  dndPuts: { start: string; end: string; timezone: string }[]
  dndDeletes: number
  snoozeDeletes: string[]
  /** The writes that answer 500 until cleared. */
  fail: Set<Write>
  /** A write that waits for this promise before it answers. */
  hold: Partial<Record<Write, Promise<void>>>
  /** The reads that answer 500 until cleared. */
  failReads: Set<'matrix' | 'dnd' | 'snoozes'>
}

export function fakeNotifications(start: Partial<Pick<FakeNotifications, 'cells' | 'dnd' | 'snoozes'>> = {}): FakeNotifications {
  const state: FakeNotifications = {
    cells: [],
    dnd: null,
    snoozes: [],
    ...start,
    matrixPuts: [],
    dndPuts: [],
    dndDeletes: 0,
    snoozeDeletes: [],
    fail: new Set(),
    hold: {},
    failReads: new Set(),
  }
  const failure = () => HttpResponse.json({ error: 'upsert failed' }, { status: 500 })

  server.use(
    http.get(`${API}/preferences/matrix`, () =>
      state.failReads.has('matrix') ? failure() : HttpResponse.json({ cells: state.cells }),
    ),
    http.put(`${API}/preferences/matrix`, async ({ request }) => {
      const { cells } = (await request.json()) as { cells: PrefCell[] }
      state.matrixPuts.push(cells)
      await state.hold.matrix
      if (state.fail.has('matrix')) return failure()
      state.cells = cells.map((c) => ({ tenant_id: TENANT, user_id: USER, ...c }))
      return HttpResponse.json({ cells })
    }),
    http.get(`${API}/dnd`, () => (state.failReads.has('dnd') ? failure() : HttpResponse.json({ dnd: state.dnd }))),
    http.put(`${API}/dnd`, async ({ request }) => {
      const body = (await request.json()) as FakeNotifications['dndPuts'][number]
      state.dndPuts.push(body)
      await state.hold['dnd-put']
      if (state.fail.has('dnd-put')) return failure()
      state.dnd = serverDnd(body.start, body.end, body.timezone)
      return HttpResponse.json({ ...state.dnd, updated_at: '0001-01-01T00:00:00Z' })
    }),
    http.delete(`${API}/dnd`, async () => {
      state.dndDeletes += 1
      await state.hold['dnd-delete']
      if (state.fail.has('dnd-delete')) return failure()
      state.dnd = null
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(`${API}/snoozes`, () =>
      state.failReads.has('snoozes') ? failure() : HttpResponse.json({ snoozes: state.snoozes }),
    ),
    http.delete(`${API}/snooze/:id`, async ({ params }) => {
      const id = String(params.id)
      state.snoozeDeletes.push(id)
      await state.hold['snooze-delete']
      if (state.fail.has('snooze-delete')) return failure()
      state.snoozes = state.snoozes.filter((s) => s.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return state
}

/** My settings on a real router, open at Notifications, with the frame's real bar. */
export function openNotifications(): Promise<RoutedTest> {
  return renderRouteAt({
    routePath: '/settings',
    routeOptions: {
      component: () => <SettingsPageView sections={sectionsOf({ notifications: NotificationsSection })} />,
      validateSearch: validateSettingsSearch,
    },
    path: '/settings?section=notifications',
  })
}

/** The same, once the matrix and the window have landed. */
export async function openLoaded(): Promise<void> {
  await openNotifications()
  await screen.findByTestId('prefs-cell-comment.mention-email')
  await screen.findByTestId('dnd-start')
}

export const SAVE_ERROR = "Couldn't save Notifications. Try again."
export const cell = (event: string, channel: string) => screen.getByTestId(`prefs-cell-${event}-${channel}`)
export const bar = () => screen.queryByRole('region', { name: 'Unsaved changes' })
export const saved = () => screen.findByText('Your settings are saved.')

/** What a tab coming back does: every stale query refetches. Reset with `setFocused(undefined)`. */
export function refocusWindow(): void {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}
