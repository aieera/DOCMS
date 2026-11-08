// The Reports panels (SP5 §7.2, §7.4, PF-21): the Custom panel stays mounted and hidden so a tab
// switch loses nothing, each tab has its own header actions, and a member gets the Overview alone,
// with no builder behind it and no /analytics/* request. The URL is in -reports.tabs.test.tsx.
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
// The KPI numerals count up on animation frames, outside act; this file never reads them mid-count.
vi.mock('@/hooks/useCountUp', () => ({ useCountUp: (value: number) => value }))
vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))
vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  downloadCsv: vi.fn(),
}))

import { listDatasets, listReports, runQuery, type QueryResult } from '@/api/analytics'
import { search } from '@/api/search'
import { getWorkspaces } from '@/api/workspaces'
import { deferred } from '@/components/reports/__tests__/reportBuilderFixtures'
import { downloadCsv } from '@/lib/download'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { FACET_RESPONSE, RESULT, TODAY, WORKSPACES, renderReports, resetReportsApi, tab } from './-reportsRoute'

const exportButton = () => screen.getByRole('button', { name: 'Export CSV' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(TODAY)
  resetReportsApi()
  vi.mocked(downloadCsv).mockReset()
})

afterEach(() => {
  // Unmount first: with the page still up, clearing the user remounts it without the tabs, outside act.
  cleanup()
  vi.useRealTimers()
  useAuthStore.setState({ user: null })
})

describe('Reports — both panels stay mounted', () => {
  it('keeps a result across a trip to the Overview, without running it again, and hides it there', async () => {
    const user = userEvent.setup()
    await renderReports('/reports?tab=custom')
    await user.click(await screen.findByRole('button', { name: 'Documents by class' }))
    expect(await screen.findByTestId('result-table')).toBeVisible()

    await user.click(tab('Overview'))
    expect(await screen.findByRole('heading', { level: 2, name: 'Highlights' })).toBeVisible()
    // Mounted, and not shown: `forceMount` alone would draw both panels at once (PF-21).
    expect(screen.getByTestId('result-table')).not.toBeVisible()
    expect(screen.queryByRole('button', { name: 'Documents by class' })).toBeNull()

    await user.click(tab('Custom report'))
    await waitFor(() => expect(screen.getByTestId('result-table')).toBeVisible())
    expect(runQuery).toHaveBeenCalledTimes(1)
  })

  it('takes the Overview away while Custom is showing', async () => {
    await renderReports('/reports?tab=custom')
    await screen.findByRole('button', { name: 'Item type' })
    expect(screen.queryByRole('heading', { level: 2, name: 'Highlights' })).toBeNull()
  })

  it('lands a run that finishes while the Overview is showing', async () => {
    const pending = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValue(pending.promise)
    const user = userEvent.setup()
    await renderReports('/reports?tab=custom')
    await user.click(await screen.findByRole('button', { name: 'Documents by class' }))
    await user.click(tab('Overview'))
    await screen.findByRole('heading', { level: 2, name: 'Highlights' })

    await act(async () => { pending.resolve(RESULT) })

    await user.click(tab('Custom report'))
    await waitFor(() => expect(screen.getByTestId('result-table')).toBeVisible())
    expect(runQuery).toHaveBeenCalledTimes(1)
  })
})

describe('Reports — header actions', () => {
  it('Overview: a named range select and Export CSV, none of the builder\'s', async () => {
    await renderReports()
    await waitFor(() => expect(exportButton()).toBeEnabled())
    const label = screen.getByText('Date range')
    expect(label).toHaveClass('sr-only')
    expect(screen.getByRole('combobox', { name: 'Date range' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'PDF' })).toBeNull()
    expect(screen.queryByTestId('save-report')).toBeNull()
    expect(screen.queryByTestId('export-csv')).toBeNull()
  })

  it('Export CSV waits for both the facets and the workspaces', async () => {
    const facets = deferred<typeof FACET_RESPONSE>()
    const workspaces = deferred<typeof WORKSPACES>()
    vi.mocked(search).mockReturnValue(facets.promise as never)
    vi.mocked(getWorkspaces).mockReturnValue(workspaces.promise as never)
    await renderReports()
    expect(exportButton()).toBeDisabled()
    await act(async () => { facets.resolve(FACET_RESPONSE) })
    expect(exportButton()).toBeDisabled()
    await act(async () => { workspaces.resolve(WORKSPACES) })
    await waitFor(() => expect(exportButton()).toBeEnabled())
  })

  it('saves the loaded Overview as sedoc-overview-{range}-{date}.csv', async () => {
    const user = userEvent.setup()
    await renderReports('/reports?range=6m')
    await waitFor(() => expect(exportButton()).toBeEnabled())
    await user.click(exportButton())
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, text] = vi.mocked(downloadCsv).mock.lastCall!
    expect(filename).toBe('sedoc-overview-6m-2026-10-27.csv')
    const lines = text.split('\r\n')
    expect(lines[0]).toBe('section,label,value')
    expect(lines).toEqual(expect.arrayContaining(['kpi,documents,42', 'workspace,Contracts,12', 'documents_added,2026-10,6']))
    expect(lines.filter((l) => l.startsWith('documents_added,'))).toHaveLength(6)
  })

  // The file's name is a stamp for the person, not the data: both ends of the local day. Each case
  // runs in a zone where the UTC date is another day, so a UTC date would slip to the 26th or the
  // 28th; under UTC itself the two agree and the case would pass whatever the code did.
  describe('dates the file by the viewer\'s own calendar', () => {
    const was = process.env.TZ
    afterEach(() => {
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    })

    it.each([
      [0, 30, 'Asia/Riyadh'],
      [23, 30, 'America/New_York'],
    ] as const)('at %i:%i in %s', async (hours, minutes, zone) => {
      process.env.TZ = zone
      vi.setSystemTime(new Date(2026, 9, 27, hours, minutes))
      expect(new Date().getUTCDate(), 'the zone puts the UTC date on another day').not.toBe(27)
      const user = userEvent.setup()
      await renderReports()
      await waitFor(() => expect(exportButton()).toBeEnabled())
      await user.click(exportButton())
      expect(vi.mocked(downloadCsv).mock.lastCall?.[0]).toBe('sedoc-overview-12m-2026-10-27.csv')
    })
  })

  it('exports what one source has when the other failed', async () => {
    vi.mocked(search).mockRejectedValue(new Error('down'))
    const user = userEvent.setup()
    await renderReports()
    await waitFor(() => expect(exportButton()).toBeEnabled())
    await user.click(exportButton())
    const text = vi.mocked(downloadCsv).mock.lastCall![1]
    expect(text).toContain('workspace,Contracts,12')
    expect(text).not.toMatch(/^documents_added,/m)
    expect(text).toContain('note,documents_added,unavailable')
  })

  it('has nothing to save when both sources failed', async () => {
    vi.mocked(search).mockRejectedValue(new Error('down'))
    vi.mocked(getWorkspaces).mockRejectedValue(new Error('down'))
    await renderReports()
    await screen.findByTestId('kpi-strip-error')
    expect(exportButton()).toBeDisabled()
  })

  it('Custom: CSV, PDF and Save, disabled as they were until there is a result or a measure', async () => {
    const user = userEvent.setup()
    await renderReports('/reports?tab=custom')
    await screen.findByRole('button', { name: 'Item type' })
    expect(screen.queryByRole('combobox', { name: 'Date range' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Export CSV' })).toBeNull()
    expect(screen.getByTestId('export-csv')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'PDF' })).toBeDisabled()
    expect(screen.getByTestId('save-report')).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Documents' }))
    expect(screen.getByTestId('save-report')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Documents' }))

    await user.click(screen.getByTestId('run-query'))
    await screen.findByTestId('result-table')
    expect(screen.getByTestId('export-csv')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'PDF' })).toBeEnabled()
    await user.click(screen.getByTestId('export-csv'))
    expect(vi.mocked(downloadCsv).mock.lastCall?.[0]).toBe('report.csv')
  })
})

describe.each(['member', 'compliance_officer'])('Reports — a %s', (role) => {
  const noBuilder = () => {
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByTestId('run-query')).toBeNull()
    expect(screen.queryByTestId('dataset-select')).toBeNull()
    expect(screen.queryByTestId('save-report')).toBeNull()
    expect(screen.queryByTestId('export-csv')).toBeNull()
    expect(listDatasets).not.toHaveBeenCalled()
    expect(listReports).not.toHaveBeenCalled()
    expect(runQuery).not.toHaveBeenCalled()
  }

  it('sees the Overview, with its actions, and no tabs', async () => {
    await renderReports('/reports', role)
    expect(await screen.findByRole('heading', { level: 2, name: 'Highlights' })).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Date range' })).toBeInTheDocument()
    await waitFor(() => expect(exportButton()).toBeEnabled())
    noBuilder()
  })

  it('cannot reach the builder with ?tab=custom', async () => {
    await renderReports('/reports?tab=custom', role)
    expect(await screen.findByRole('heading', { level: 2, name: 'Highlights' })).toBeVisible()
    expect(screen.getByText('How documents move through your workspaces, over the last 12 months.')).toBeInTheDocument()
    await waitFor(() => expect(exportButton()).toBeEnabled())
    noBuilder()
  })
})

describe('Reports — axe', () => {
  it.each(AXE_MODES)('the populated Overview has no axe violations in %s', async (mode) => {
    await renderReports('/reports', 'owner', (page) => inMode(<>{page}</>, mode))
    await waitFor(() => expect(exportButton()).toBeEnabled())
    await screen.findByText('Across 2 workspaces')
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('Custom with a result has no axe violations in %s', async (mode) => {
    const user = userEvent.setup()
    await renderReports('/reports?tab=custom', 'owner', (page) => inMode(<>{page}</>, mode))
    await user.click(await screen.findByRole('button', { name: 'Documents by class' }))
    await screen.findByTestId('result-table')
    await expectNoAxeViolations(document.body)
  })
})
