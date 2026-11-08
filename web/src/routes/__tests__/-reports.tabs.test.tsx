// The Reports shell (SP5 §7.1, §7.4): which tab and which range are the URL's to say, written
// without a new history entry, and the tablist's keyboard in both directions. The panels and the
// header actions are in -reports.panels.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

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
vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))

import { useAuthStore } from '@/store/authStore'
import arCommon from '../../../public/locales/ar/common.json'
import { TODAY, monthRows, renderReports, resetReportsApi, tab } from './-reportsRoute'

const LEAD_12M = 'How documents move through your workspaces, over the last 12 months.'
const LEAD_6M = 'How documents move through your workspaces, over the last 6 months.'
const LEAD_YTD = 'How documents move through your workspaces, so far this year.'

beforeEach(() => {
  // Only Date: user-event waits on real timers (PF-44).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
  resetReportsApi()
})

afterEach(async () => {
  // Unmount first: with the page still up, clearing the user remounts it without the tabs, outside act.
  cleanup()
  vi.useRealTimers()
  useAuthStore.setState({ user: null })
  await act(async () => { await i18n.changeLanguage('en') })
})

async function chooseRange(name: string) {
  const user = userEvent.setup()
  await user.click(screen.getByRole('combobox', { name: 'Date range' }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('Reports — the tab and the range live in the URL', () => {
  it('opens an admin on the Overview, over the last 12 months', async () => {
    await renderReports('/reports', 'admin')
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Custom report')).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tablist', { name: 'Report views' })).toBeInTheDocument()
    expect(screen.getByText(LEAD_12M)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Date range' })).toHaveTextContent('Last 12 months')
    for (const name of ['Documents added', 'Highlights', 'Breakdown', 'Workspace summary']) {
      expect(await screen.findByRole('heading', { level: 2, name })).toBeInTheDocument()
    }
    await waitFor(() => expect(monthRows()).toBe(12))
    expect(await screen.findByText('Across 2 workspaces')).toBeInTheDocument()
  })

  it('writes a range to the URL over the current entry, and the lead and the chart follow', async () => {
    const router = await renderReports()
    await waitFor(() => expect(monthRows()).toBe(12))
    const entries = router.history.length
    await chooseRange('Last 6 months')
    await waitFor(() => expect(router.state.location.search).toEqual({ range: '6m' }))
    expect(router.history.length).toBe(entries)
    expect(screen.getByText(LEAD_6M)).toBeInTheDocument()
    expect(screen.queryByText(LEAD_12M)).not.toBeInTheDocument()
    expect(monthRows()).toBe(6)
  })

  it('reads the year to date from the URL: January to this month', async () => {
    await renderReports('/reports?range=ytd')
    await waitFor(() => expect(monthRows()).toBe(10))
    expect(screen.getByText(LEAD_YTD)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Date range' })).toHaveTextContent('This year')
  })

  it('opens the builder from ?tab=custom, with the Custom lead', async () => {
    await renderReports('/reports?tab=custom')
    expect(tab('Custom report')).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('button', { name: 'Item type' })).toBeVisible()
    expect(screen.getByText('Governed analytics over your documents, versions and tasks.')).toBeInTheDocument()
    expect(screen.queryByText(LEAD_12M)).not.toBeInTheDocument()
  })

  it('writes the tab to the URL over the current entry, and keeps the range', async () => {
    const user = userEvent.setup()
    const router = await renderReports('/reports?range=6m')
    const entries = router.history.length
    await user.click(tab('Custom report'))
    await waitFor(() => expect(router.state.location.search).toEqual({ range: '6m', tab: 'custom' }))
    expect(router.history.length).toBe(entries)
    expect(tab('Custom report')).toHaveAttribute('aria-selected', 'true')
    await user.click(tab('Overview'))
    await waitFor(() => expect(router.state.location.search).toEqual({ range: '6m', tab: 'overview' }))
    expect(screen.getByText(LEAD_6M)).toBeInTheDocument()
  })

  it('falls back to the defaults on an invalid tab or range, and drops them from the URL', async () => {
    const router = await renderReports('/reports?tab=nope&range=9y')
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(LEAD_12M)).toBeInTheDocument()
    await waitFor(() => expect(monthRows()).toBe(12))
    await chooseRange('This year')
    await waitFor(() => expect(router.state.location.search).toEqual({ range: 'ytd' }))
  })
})

describe('Reports — the tablist from the keyboard', () => {
  const selected = () =>
    within(screen.getByRole('tablist')).getByRole('tab', { selected: true }).textContent

  it('moves with the arrows, jumps with Home and End, and activates what it focuses', async () => {
    const user = userEvent.setup()
    const router = await renderReports()
    act(() => { tab('Overview').focus() })
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(tab('Custom report')).toHaveFocus())
    await waitFor(() => expect(selected()).toBe('Custom report'))
    expect(router.state.location.search).toEqual({ tab: 'custom' })
    await user.keyboard('{Home}')
    await waitFor(() => expect(tab('Overview')).toHaveFocus())
    await waitFor(() => expect(selected()).toBe('Overview'))
    await user.keyboard('{End}')
    await waitFor(() => expect(tab('Custom report')).toHaveFocus())
    await waitFor(() => expect(selected()).toBe('Custom report'))
  })

  it('follows the reading direction in Arabic: ArrowLeft goes forward', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const user = userEvent.setup()
    await renderReports()
    const { tab_overview: overview, tab_custom: custom } = arCommon.reports
    act(() => { tab(overview).focus() })
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => expect(tab(custom)).toHaveFocus())
    await waitFor(() => expect(selected()).toBe(custom))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(tab(overview)).toHaveFocus())
    await waitFor(() => expect(selected()).toBe(overview))
  })
})
