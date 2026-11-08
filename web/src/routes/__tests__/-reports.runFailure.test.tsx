// A run the reader cannot see fail (SP5 §7.5, final review M6). The Custom panel stays mounted behind
// the Overview, so a run can fail there. Its inline row (PF-17) is out of view, so that one failure
// is also a toast. A failure on the Custom tab, or one a later run replaced, is not.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: '/reports', ...opts } as never),
  }
})

vi.mock('@/api/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/analytics')>()),
  listDatasets: vi.fn(),
  runQuery: vi.fn(),
  listReports: vi.fn(),
  createReport: vi.fn(),
  updateReport: vi.fn(),
  deleteReport: vi.fn(),
}))
vi.mock('@/hooks/useCountUp', () => ({ useCountUp: (value: number) => value }))
vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

import { runQuery, type QueryResult } from '@/api/analytics'
import { deferred, httpError } from '@/components/reports/__tests__/reportBuilderFixtures'
import { notify } from '@/lib/notify'
import { useAuthStore } from '@/store/authStore'
import { RESULT, TODAY, renderReports, resetReportsApi, tab } from './-reportsRoute'

/** The Custom tab with a run in flight; the test settles it. */
async function startRun() {
  const user = userEvent.setup()
  await renderReports('/reports?tab=custom')
  const held = deferred<QueryResult>()
  vi.mocked(runQuery).mockReturnValue(held.promise)
  await user.click(await screen.findByRole('button', { name: 'Documents by class' }))
  return { user, held }
}
const leaveForOverview = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(tab('Overview'))
  await screen.findByRole('heading', { level: 2, name: 'Highlights' })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
  resetReportsApi()
  vi.mocked(notify.error).mockReset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAuthStore.setState({ user: null })
})

describe('Reports — a run that fails out of view', () => {
  it('toasts a failure that lands behind the Overview, once, and shows it inline on the way back', async () => {
    const { user, held } = await startRun()
    await leaveForOverview(user)
    await act(async () => { held.reject(httpError(500)) })

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Query failed'))

    await user.click(tab('Custom report'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Query failed')
    expect(notify.error).toHaveBeenCalledTimes(1)
  })

  it('gives the server\'s reason, as the inline row does', async () => {
    const { user, held } = await startRun()
    await leaveForOverview(user)
    await act(async () => { held.reject(httpError(400, { error: 'Too many dimensions' })) })
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Too many dimensions'))
  })

  it('says a 403 needs an admin, as the inline row does', async () => {
    const { user, held } = await startRun()
    await leaveForOverview(user)
    await act(async () => { held.reject(httpError(403, { error: 'forbidden' })) })
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Custom reports need an admin.'))
  })

  it('stays inline alone when the failure lands on the Custom tab, even after leaving it', async () => {
    const { user, held } = await startRun()
    await act(async () => { held.reject(httpError(500)) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Query failed')

    await leaveForOverview(user)
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('says nothing for an earlier run that a later one replaced', async () => {
    const { user, held } = await startRun()
    const later = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValue(later.promise)
    await user.click(screen.getByRole('button', { name: 'Uploads per month' }))
    await leaveForOverview(user)

    await act(async () => { held.reject(httpError(500)) })
    await act(async () => { later.resolve(RESULT) })

    await user.click(tab('Custom report'))
    await waitFor(() => expect(screen.getByTestId('result-table')).toBeVisible())
    expect(notify.error).not.toHaveBeenCalled()
  })
})
