// Saved reports and the result controls in the report builder (SP5 §7.4): the confirm dialog that
// replaced confirm(), saving, the chart-type group, and axe with a result on screen.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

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

import { createReport, deleteReport, listReports, runQuery, updateReport } from '@/api/analytics'
import { downloadCsv } from '@/lib/download'
import { notify } from '@/lib/notify'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import {
  SILENT, bare, chip, deferred, httpError, renderHarness, renderRoute, report, resetBuilderMocksEachTest, rowOf, run,
} from './reportBuilderFixtures'
import { Harness } from './reportBuilderHarness'

resetBuilderMocksEachTest()

describe('deleting a saved report', () => {
  beforeEach(() => {
    vi.mocked(listReports).mockResolvedValue([report()])
  })

  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: /^Delete report/ }))
    return screen.findByRole('alertdialog')
  }

  it('asks first, in a destructive dialog with focus on Cancel, and Cancel calls nothing', async () => {
    const { user } = await renderHarness()
    const opener = await screen.findByRole('button', { name: /^Delete report/ })
    const dialog = await openDialog(user)

    expect(bare(within(dialog).getByRole('heading').textContent)).toBe('Delete report “Q3 uploads”?')
    expect(dialog).toHaveTextContent('The saved report and its schedule are removed. Results already delivered are not changed.')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toHaveClass('bg-destructive')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteReport).not.toHaveBeenCalled()
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('Confirm deletes it, says so once, refreshes the list and leaves focus in the card', async () => {
    const { user } = await renderHarness()
    const dialog = await openDialog(user)
    vi.mocked(listReports).mockResolvedValue([])
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleteReport).toHaveBeenCalledExactlyOnceWith('r-1', SILENT)
    expect(notify.success).toHaveBeenCalledExactlyOnceWith('Report deleted')
    expect(await screen.findByText('None yet — build a query and save it.')).toBeInTheDocument()
    // The opener left with its row, so focus lands on the card's title and not on <body>.
    await waitFor(() => expect(screen.getByText('Saved reports')).toHaveFocus())
  })

  it('a failed delete raises one toast and leaves the dialog open to try again', async () => {
    vi.mocked(deleteReport).mockRejectedValue(httpError(500))
    const { user } = await renderHarness()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('Could not delete report'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('frees Save when the report that was open is deleted: it now creates a new one', async () => {
    vi.mocked(runQuery).mockResolvedValue(rowOf('kept-row'))
    vi.mocked(createReport).mockResolvedValue(report({ id: 'r-2', name: 'Fresh' }))
    const { user } = await renderRoute()
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByRole('cell', { name: 'kept-row' })
    expect(screen.getByTestId('save-report')).toHaveTextContent('Save changes')

    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('save-report')).toHaveTextContent(/^Save$/)
    expect(screen.getByRole('cell', { name: 'kept-row' })).toBeInTheDocument()

    await user.click(screen.getByTestId('save-report'))
    await user.type(await screen.findByTestId('report-name'), 'Fresh')
    await user.click(await screen.findByTestId('report-save-confirm'))
    await waitFor(() => expect(createReport).toHaveBeenCalledTimes(1))
    expect(updateReport).not.toHaveBeenCalled()
  })

  it('leaves the open report open when another one is deleted', async () => {
    const other = report({ id: 'r-2', name: 'Other' })
    vi.mocked(listReports).mockResolvedValue([report(), other])
    const { user } = await renderRoute()
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByTestId('result-table')
    await user.click(screen.getByRole('button', { name: /^Delete report .*Other/ }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('save-report')).toHaveTextContent('Save changes')
  })

  it('Escape does not close the dialog while the delete is on its way', async () => {
    const pending = deferred<void>()
    vi.mocked(deleteReport).mockReturnValue(pending.promise)
    const { user } = await renderHarness()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    pending.resolve()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('gives the rail\'s small icon buttons a 24 px target, and the delete stays reachable by keyboard', async () => {
    const { user } = await renderHarness()
    const del = await screen.findByRole('button', { name: /^Delete report/ })
    expect(del).toHaveClass('h-6', 'w-6', 'focus-visible:opacity-100')
    await user.click(chip('Filter'))
    expect(screen.getByRole('button', { name: 'Remove filter' })).toHaveClass('h-6', 'w-6')
  })
})

describe('saving', () => {
  const save = async (user: ReturnType<typeof userEvent.setup>, name?: string) => {
    await user.click(screen.getByTestId('save-report'))
    if (name) await user.type(await screen.findByTestId('report-name'), name)
    await user.click(await screen.findByTestId('report-save-confirm'))
  }

  it('creates quietly and reports once; the builder then edits what it saved', async () => {
    vi.mocked(createReport).mockResolvedValue(report({ id: 'r-2', name: 'Fresh' }))
    const { user } = await renderRoute()
    await save(user, 'Fresh')
    await waitFor(() => expect(notify.success).toHaveBeenCalledExactlyOnceWith('Report saved'))
    expect(vi.mocked(createReport).mock.lastCall?.[1]).toEqual(SILENT)
    expect(screen.getByTestId('save-report')).toHaveTextContent('Save changes')
    await waitFor(() => expect(listReports).toHaveBeenCalledTimes(2))
  })

  it('names the delivery channels for people, and saves the stored value of the ones ticked', async () => {
    vi.mocked(createReport).mockResolvedValue(report({ id: 'r-2', name: 'Fresh' }))
    const { user } = await renderRoute()
    await user.click(screen.getByTestId('save-report'))
    await user.type(await screen.findByTestId('report-name'), 'Fresh')
    await user.click(screen.getByTestId('report-scheduled'))
    expect(screen.getByRole('checkbox', { name: 'In-app' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Digest' })).not.toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Email' }))
    await user.click(screen.getByTestId('report-save-confirm'))
    await waitFor(() => expect(createReport).toHaveBeenCalledTimes(1))
    expect(vi.mocked(createReport).mock.lastCall?.[0].channels).toEqual(['in_app', 'email'])
  })

  it('names the result on screen after the report it was just saved as', async () => {
    vi.mocked(createReport).mockResolvedValue(report({ id: 'r-2', name: 'Fresh' }))
    const { user } = await renderRoute()
    await run(user)
    await screen.findByTestId('result-table')
    await save(user, 'Fresh')
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    await user.click(screen.getByTestId('export-csv'))
    expect(vi.mocked(downloadCsv).mock.lastCall?.[0]).toBe('Fresh.csv')
  })

  it('updates the loaded report quietly, and a failure raises one toast', async () => {
    vi.mocked(listReports).mockResolvedValue([report()])
    vi.mocked(updateReport).mockRejectedValue(httpError(500))
    const { user } = await renderRoute()
    await user.click(await screen.findByTestId('report-item-r-1'))
    await screen.findByTestId('result-table')
    await save(user)
    await waitFor(() => expect(toast.error).toHaveBeenCalledExactlyOnceWith('Could not save report'))
    expect(vi.mocked(updateReport).mock.lastCall?.[0]).toBe('r-1')
    expect(vi.mocked(updateReport).mock.lastCall?.[2]).toEqual(SILENT)
  })
})

describe('the result controls', () => {
  it('picks the chart type in a SegmentedControl named "Chart type", test ids kept', async () => {
    const { user, container } = await renderHarness()
    await run(user)
    await screen.findByTestId('result-table')
    const group = screen.getByRole('group', { name: 'Chart type' })
    expect(group).toHaveAttribute('data-testid', 'segmented-control')
    for (const id of ['chart-table', 'chart-bar', 'chart-line', 'chart-pie']) {
      expect(within(group).getByTestId(id)).toBeInTheDocument()
    }
    expect(within(group).getByTestId('chart-bar')).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.recharts-responsive-container')).not.toBeNull()

    await user.click(within(group).getByTestId('chart-table'))
    expect(within(group).getByTestId('chart-table')).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.recharts-responsive-container')).toBeNull()
    expect(screen.getByTestId('result-table')).toBeInTheDocument()
  })

  it('keeps the date inputs left to right in every language', async () => {
    await renderHarness()
    expect(screen.getByLabelText('From')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByLabelText('To')).toHaveAttribute('dir', 'ltr')
  })
})

describe('axe', () => {
  it.each(AXE_MODES)('has no violations with a result, in %s', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Harness />, mode))
    await user.click(await screen.findByTestId('run-query'))
    await screen.findByTestId('result-table')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no violations after a failed run, in %s', async (mode) => {
    vi.mocked(runQuery).mockRejectedValue(httpError(500))
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Harness />, mode))
    await user.click(await screen.findByTestId('run-query'))
    await screen.findByRole('alert')
    await expectNoAxeViolations(container)
  })
})
