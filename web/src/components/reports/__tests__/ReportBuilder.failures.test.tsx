// A failed run or read in the report builder (SP5 §7.5, PF-17): reported once, inline, by the
// builder and not by the client's toast as well.
import { describe, it, expect, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
}))
vi.mock('@/api/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/analytics')>()),
  listDatasets: vi.fn(),
  runQuery: vi.fn(),
  listReports: vi.fn(),
  createReport: vi.fn(),
  updateReport: vi.fn(),
  deleteReport: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('@/lib/download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download')>()),
  downloadCsv: vi.fn(),
}))

import { listDatasets, listReports, runQuery } from '@/api/analytics'
import { notify } from '@/lib/notify'
import { renderWithProviders } from '@/test/renderWithProviders'
import { SILENT, chip, httpError, renderHarness, report, resetBuilderMocksEachTest, run } from './reportBuilderFixtures'
import { Harness } from './reportBuilderHarness'

resetBuilderMocksEachTest()

describe('a failed run (one report, inline)', () => {
  const noToast = () => {
    expect(toast.error).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
  }

  it('shows "Query failed" with a Retry that re-runs the query that failed', async () => {
    vi.mocked(runQuery).mockRejectedValueOnce(httpError(500))
    const { user } = await renderHarness()
    await run(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Query failed')
    noToast()

    // The builder moves on; Retry still means the query that failed.
    await user.click(chip('Item type'))
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByTestId('result-table')
    expect(runQuery).toHaveBeenCalledTimes(2)
    expect(vi.mocked(runQuery).mock.calls[1]).toEqual(vi.mocked(runQuery).mock.calls[0])
    expect(screen.queryByText('Query failed')).not.toBeInTheDocument()
  })

  it('says a 403 needs an admin, with no Retry and no toast', async () => {
    vi.mocked(runQuery).mockRejectedValue(httpError(403, { error: 'forbidden' }))
    const { user } = await renderHarness()
    await run(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Custom reports need an admin.')
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    noToast()
  })

  it('keeps the server\'s reason where it gave one, as the toast did', async () => {
    vi.mocked(runQuery).mockRejectedValue(httpError(400, { error: 'Too many dimensions' }))
    const { user } = await renderHarness()
    await run(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many dimensions')
  })

  it('leaves the previous result on screen under the error', async () => {
    const { user } = await renderHarness()
    await run(user)
    await screen.findByTestId('result-table')
    vi.mocked(runQuery).mockRejectedValue(httpError(500))
    await run(user)
    await screen.findByRole('alert')
    expect(screen.getByTestId('result-table')).toBeInTheDocument()
  })

  it('leaves the presets on screen under the error when nothing has run yet', async () => {
    vi.mocked(runQuery).mockRejectedValue(httpError(500))
    const { user } = await renderHarness()
    await user.click(screen.getByRole('button', { name: 'Uploads per month' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Documents by class' })).toBeInTheDocument()
  })

  it('clears the failure when the dataset changes', async () => {
    vi.mocked(runQuery).mockRejectedValue(httpError(500))
    const { user } = await renderHarness()
    await run(user)
    await screen.findByRole('alert')
    await user.click(screen.getByRole('combobox', { name: 'Dataset' }))
    await user.click(await screen.findByRole('option', { name: 'Tasks' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})

describe('reads', () => {
  it('runs quietly: a failed read is reported here, not by the client\'s toast as well', async () => {
    await renderHarness()
    expect(listDatasets).toHaveBeenCalledExactlyOnceWith(SILENT)
    expect(listReports).toHaveBeenCalledExactlyOnceWith(SILENT)
  })

  it('reports failed datasets in the builder, with a Retry that brings it back', async () => {
    vi.mocked(listDatasets).mockRejectedValueOnce(httpError(500))
    const user = userEvent.setup()
    renderWithProviders(<Harness />)
    expect(await screen.findByText('Couldn\'t load this.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'Item type' })).toBeInTheDocument()
    expect(screen.queryByText('Couldn\'t load this.')).not.toBeInTheDocument()
  })

  it('reports failed saved reports instead of claiming there are none', async () => {
    vi.mocked(listReports).mockRejectedValueOnce(httpError(500))
    const { user } = await renderHarness()
    expect(await screen.findByText('Couldn\'t load this.')).toBeInTheDocument()
    expect(screen.queryByText('None yet — build a query and save it.')).not.toBeInTheDocument()
    vi.mocked(listReports).mockResolvedValue([report()])
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('report-item-r-1')).toBeInTheDocument()
  })

  it('a 403 on the saved reports reads like the one on a run: no Retry', async () => {
    vi.mocked(listReports).mockRejectedValue(httpError(403))
    await renderHarness()
    expect(await screen.findByText('Custom reports need an admin.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('reads nothing while disabled (members must not fire /analytics/*)', async () => {
    await renderHarness(false)
    expect(screen.getByTestId('run-query')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Couldn\'t load this.')).not.toBeInTheDocument())
    expect(listDatasets).not.toHaveBeenCalled()
    expect(listReports).not.toHaveBeenCalled()
  })
})
