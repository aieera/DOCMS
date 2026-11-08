// The report builder as a hook and a component (SP5 §7.4, §7.5, PF-6): every behaviour the route
// had, and the order two runs land in. Failures are in ReportBuilder.failures.test.tsx, saved
// reports and the result controls in ReportBuilder.saved.test.tsx, the chart's colours and folding
// in ResultChart.test.tsx.
import { describe, it, expect, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'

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
// The route's Overview reads these too, on either tab.
vi.mock('@/api/search', () => ({ search: vi.fn(() => Promise.resolve({ results: [], total_count: 0 })) }))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn(() => Promise.resolve([])) }))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  downloadCsv: vi.fn(),
}))

import { listReports, runQuery, type AnalyticsQuery, type QueryResult } from '@/api/analytics'
import { downloadCsv } from '@/lib/download'
import { notify } from '@/lib/notify'
import {
  RESULT, SILENT, chip, deferred, headers, httpError, renderHarness, renderRoute, report,
  resetBuilderMocksEachTest, rowOf, run, settle,
} from './reportBuilderFixtures'

resetBuilderMocksEachTest()

describe('useReportBuilder + ReportBuilder: what the route did', () => {
  it('changing the dataset resets group-bys, measures, filters, the result and the loaded report', async () => {
    vi.mocked(listReports).mockResolvedValue([report()])
    const { user } = await renderRoute()
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByTestId('result-table')
    await user.click(screen.getByRole('button', { name: 'Filter' }))

    await user.click(screen.getByRole('combobox', { name: 'Dataset' }))
    await user.click(await screen.findByRole('option', { name: 'Tasks' }))

    expect(screen.queryByTestId('result-table')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Build your first report' })).toBeInTheDocument()
    expect(screen.getByTestId('save-report')).toHaveTextContent(/^Save$/)
    expect(screen.queryByRole('combobox', { name: 'Filter field' })).not.toBeInTheDocument()
    expect(chip('Status')).toHaveAttribute('aria-pressed', 'false')
    expect(chip('Tasks')).toHaveAttribute('aria-pressed', 'true')

    await run(user)
    expect(vi.mocked(runQuery).mock.lastCall).toEqual([{ dataset: 'tasks', dimensions: [], measures: ['count'] }, SILENT])
  })

  it('refuses a fourth group-by with one message and adds nothing', async () => {
    const { user } = await renderHarness()
    await user.click(chip('Item type'))
    await user.click(chip('File format'))
    await user.click(chip('Storage region'))
    expect(notify.error).toHaveBeenCalledExactlyOnceWith('Choose at most 3.')
    expect(chip('Storage region')).toHaveAttribute('aria-pressed', 'false')
    await run(user)
    expect(vi.mocked(runQuery).mock.lastCall?.[0].dimensions).toEqual(['document_class', 'doc_type', 'mime_type'])
  })

  it.each<[string, AnalyticsQuery, string]>([
    ['Documents by class', { dataset: 'documents', dimensions: ['document_class'], measures: ['count'] }, 'chart-bar'],
    ['Uploads per month', { dataset: 'documents', dimensions: ['created_month'], measures: ['count'] }, 'chart-line'],
    ['Storage by file format', { dataset: 'documents', dimensions: ['mime_type'], measures: ['total_size_bytes'] }, 'chart-pie'],
  ])('the preset "%s" runs exactly its query and picks its chart', async (name, query, chartId) => {
    const { user } = await renderHarness()
    await user.click(screen.getByRole('button', { name }))
    await screen.findByTestId('result-table')
    expect(runQuery).toHaveBeenCalledExactlyOnceWith(query, SILENT)
    expect(screen.getByTestId(chartId)).toHaveAttribute('aria-pressed', 'true')
  })

  it('opening a saved report loads it into the builder, runs it, and Save becomes Save changes', async () => {
    const query: AnalyticsQuery = {
      dataset: 'documents', dimensions: ['created_month'], measures: ['count'],
      filters: { region_pin: ['eu', 'us'] }, time_range: { from: '2026-01-01T00:00:00Z', to: '2026-03-31T00:00:00Z' },
    }
    vi.mocked(listReports).mockResolvedValue([report({ query })])
    const { user } = await renderRoute()
    expect(screen.getByTestId('save-report')).toHaveTextContent(/^Save$/)
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByTestId('result-table')

    expect(runQuery).toHaveBeenCalledExactlyOnceWith(query, SILENT)
    expect(screen.getByTestId('save-report')).toHaveTextContent('Save changes')
    expect(chip('Month created')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('chart-line')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('combobox', { name: 'Filter field' })).toHaveTextContent('Storage region')
    expect(screen.getByRole('textbox', { name: 'values, comma-sep' })).toHaveValue('eu, us')
    expect(screen.getByLabelText('From')).toHaveValue('2026-01-01')
    expect(screen.getByLabelText('To')).toHaveValue('2026-03-31')
  })

  it('stale-result guard: a chip toggled after a run leaves the table and the tiles as they were', async () => {
    const { user } = await renderHarness()
    await run(user)
    await screen.findByTestId('result-table')
    await user.click(chip('Item type'))
    expect(headers()).toEqual(['Document class', 'Documents'])
    expect(screen.getByText('Distinct values of Document class')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Documents by Document class' })).toBeInTheDocument()
    // The tiles still read the measure column of the result, not the column the live builder implies.
    expect(screen.getByText('59')).toBeInTheDocument()
    const top = screen.getByText('Largest group').parentElement as HTMLElement
    expect(within(top).getByText('contract')).toBeInTheDocument()
  })

  it('names the shown result after the dataset it ran on, while the next one is on its way (resultDataset)', async () => {
    const tasks = report({ query: { dataset: 'tasks', dimensions: ['status'], measures: ['count'] } })
    vi.mocked(listReports).mockResolvedValue([tasks])
    const { user } = await renderHarness()
    await run(user)
    await screen.findByTestId('result-table')

    vi.mocked(runQuery).mockReturnValue(new Promise(() => {}))
    await user.click(await screen.findByTestId('report-item-r-1'))
    expect(chip('Tasks')).toHaveAttribute('aria-pressed', 'true') // the builder has moved on
    expect(headers()).toEqual(['Document class', 'Documents']) // the shown result has not
  })

  it('holds the previous result at reduced opacity while a run is in flight', async () => {
    const { user } = await renderHarness()
    await run(user)
    const table = await screen.findByTestId('result-table')
    expect(table.closest('.opacity-60')).toBeNull()

    let resolve!: (r: QueryResult) => void
    vi.mocked(runQuery).mockReturnValue(new Promise((r) => { resolve = r }))
    await run(user)
    expect(screen.getByTestId('result-table').closest('.opacity-60')).not.toBeNull()
    resolve(RESULT)
    await waitFor(() => expect(screen.getByTestId('result-table').closest('.opacity-60')).toBeNull())
  })

  it('exports the raw result as CSV, named after the report it came from, only once there is a result', async () => {
    vi.mocked(listReports).mockResolvedValue([report()])
    const { user } = await renderRoute()
    expect(screen.getByTestId('export-csv')).toBeDisabled()
    await run(user)
    await screen.findByTestId('result-table')
    await user.click(screen.getByTestId('export-csv'))
    expect(downloadCsv).toHaveBeenLastCalledWith('report.csv', 'document_class,count\r\ncontract,42\r\ninvoice,17')

    vi.mocked(runQuery).mockResolvedValue(rowOf('memo'))
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByRole('cell', { name: 'memo' })
    await user.click(screen.getByTestId('export-csv'))
    expect(vi.mocked(downloadCsv).mock.lastCall?.[0]).toBe('Q3 uploads.csv')
  })

  it('a report that fails to open does not lend its name to the rows still on screen', async () => {
    const a = report({ id: 'a', name: 'A' })
    const b = report({ id: 'b', name: 'B' })
    vi.mocked(listReports).mockResolvedValue([a, b])
    const { user } = await renderRoute()
    vi.mocked(runQuery).mockResolvedValueOnce(rowOf('a-row'))
    await user.click(await screen.findByTestId('report-item-a'))
    await screen.findByRole('cell', { name: 'a-row' })

    vi.mocked(runQuery).mockRejectedValueOnce(httpError(500))
    await user.click(screen.getByTestId('report-item-b'))
    await screen.findByRole('alert')
    await user.click(screen.getByTestId('export-csv'))
    expect(downloadCsv).toHaveBeenLastCalledWith('A.csv', expect.stringContaining('a-row'))

    // Retried, it is B's result, and B's name.
    vi.mocked(runQuery).mockResolvedValueOnce(rowOf('b-row'))
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByRole('cell', { name: 'b-row' })
    await user.click(screen.getByTestId('export-csv'))
    expect(downloadCsv).toHaveBeenLastCalledWith('B.csv', expect.stringContaining('b-row'))
  })

  it('neither saves nor runs with no measure selected', async () => {
    const { user } = await renderRoute()
    await user.click(chip('Documents'))
    expect(screen.getByTestId('save-report')).toBeDisabled()
    expect(screen.getByTestId('run-query')).toBeDisabled()
  })

  it('titles a result with no group-bys, rather than ending on "by"', async () => {
    vi.mocked(runQuery).mockResolvedValue({ columns: ['count'], rows: [[42]] })
    vi.mocked(listReports).mockResolvedValue([report({ query: { dataset: 'documents', dimensions: [], measures: ['count'] } })])
    const { user } = await renderHarness()
    await user.click(await screen.findByTestId('report-item-r-1'))
    expect(await screen.findByRole('heading', { level: 2, name: 'Documents by total' })).toBeInTheDocument()
  })
})

describe('runs that overlap: only the latest lands', () => {
  const a = report({ id: 'a', name: 'A' })
  const b = report({ id: 'b', name: 'B' })

  it('keeps the report opened last when the one before it answers later', async () => {
    vi.mocked(listReports).mockResolvedValue([a, b])
    const first = deferred<QueryResult>()
    const second = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { user } = await renderRoute()
    await user.click(await screen.findByTestId('report-item-a'))
    await user.click(screen.getByTestId('report-item-b'))
    await waitFor(() => expect(runQuery).toHaveBeenCalledTimes(2))

    second.resolve(rowOf('b-row'))
    await screen.findByRole('cell', { name: 'b-row' })
    first.resolve(rowOf('a-row'))
    await settle()

    expect(screen.getByRole('cell', { name: 'b-row' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'a-row' })).not.toBeInTheDocument()
    await user.click(screen.getByTestId('export-csv'))
    expect(downloadCsv).toHaveBeenLastCalledWith('B.csv', expect.stringContaining('b-row'))
  })

  it('a superseded run that fails reports nothing', async () => {
    vi.mocked(listReports).mockResolvedValue([a, b])
    const first = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValueOnce(first.promise).mockResolvedValueOnce(rowOf('b-row'))
    const { user } = await renderHarness()
    await user.click(await screen.findByTestId('report-item-a'))
    await user.click(screen.getByTestId('report-item-b'))
    await screen.findByRole('cell', { name: 'b-row' })

    first.reject(httpError(500))
    await settle()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'b-row' })).toBeInTheDocument()
  })

  const changeDataset = async (user: Awaited<ReturnType<typeof renderHarness>>['user']) => {
    await user.click(screen.getByRole('combobox', { name: 'Dataset' }))
    await user.click(await screen.findByRole('option', { name: 'Tasks' }))
  }

  it('a run from before a dataset change does not land on the cleared builder', async () => {
    const pending = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValueOnce(pending.promise)
    const { user } = await renderHarness()
    await run(user)
    await changeDataset(user)

    pending.resolve(RESULT)
    await settle()
    expect(screen.getByRole('heading', { name: 'Build your first report' })).toBeInTheDocument()
    expect(screen.queryByTestId('result-table')).not.toBeInTheDocument()
  })

  it('nor over the run that followed the change', async () => {
    const stale = deferred<QueryResult>()
    vi.mocked(runQuery).mockReturnValueOnce(stale.promise).mockResolvedValueOnce(rowOf('task-row'))
    const { user } = await renderHarness()
    await run(user)
    await changeDataset(user)
    await run(user)
    await screen.findByRole('cell', { name: 'task-row' })

    stale.resolve(RESULT)
    await settle()
    expect(screen.getByRole('cell', { name: 'task-row' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'contract' })).not.toBeInTheDocument()
  })
})
