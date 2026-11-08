// What the ReportBuilder test files share. The vi.mock blocks stay in each test file, because
// vitest hoists them per file; this module reads the mocks they set up.
import { createElement } from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

import {
  createReport, deleteReport, listDatasets, listReports, runQuery, updateReport,
  type QueryResult, type SavedReport,
} from '@/api/analytics'
import { downloadCsv } from '@/lib/download'
import { notify } from '@/lib/notify'
import { renderWithProviders } from '@/test/renderWithProviders'
import { renderReports } from '@/routes/__tests__/-reportsRoute'
import { Harness } from './reportBuilderHarness'

export type User = ReturnType<typeof userEvent.setup>

export const SILENT = { suppressErrorToast: true }

export const DATASETS = [
  {
    name: 'documents',
    dimensions: ['document_class', 'doc_type', 'mime_type', 'region_pin', 'created_month'],
    measures: ['count', 'total_size_bytes'],
  },
  { name: 'tasks', dimensions: ['status', 'assignee_id'], measures: ['count'] },
]

export const RESULT: QueryResult = { columns: ['document_class', 'count'], rows: [['contract', 42], ['invoice', 17]] }

/** A result with one row, to tell two results apart on screen. */
export const rowOf = (name: string): QueryResult => ({ columns: ['document_class', 'count'], rows: [[name, 1]] })

export const report = (over: Partial<SavedReport> = {}): SavedReport => ({
  id: 'r-1', name: 'Q3 uploads', description: '', chart_type: 'line',
  query: { dataset: 'documents', dimensions: ['created_month'], measures: ['count'] },
  schedule_enabled: false, schedule_cron: '', schedule_interval_minutes: 0, channels: [],
  created_by: 'u-1', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  ...over,
})

export const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data } })

/** A promise the test settles by hand, to order two requests' answers. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** Lets whatever a settled request sets off finish, for tests that assert nothing changed. */
export const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

export const bare = (s: string | null) => (s ?? '').replace(/[\u2068\u2069]/g, '')
export const headers = () =>
  within(screen.getByTestId('result-table')).getAllByRole('columnheader').map((h) => h.textContent)
export const chip = (name: string) => screen.getByRole('button', { name })
export const run = (user: User) => user.click(screen.getByTestId('run-query'))

export async function renderHarness(enabled?: boolean) {
  const utils = renderWithProviders(createElement(Harness, { enabled }))
  if (enabled !== false) await screen.findByRole('button', { name: 'Item type' })
  return { ...utils, user: userEvent.setup() }
}

/** The real route on its Custom tab, for the header's controls. */
export async function renderRoute() {
  await renderReports('/reports?tab=custom')
  await screen.findByRole('button', { name: 'Item type' })
  return { user: userEvent.setup() }
}

/** Fresh mocks before each test of the calling file, and the spy on the toast undone after it. */
export function resetBuilderMocksEachTest() {
  beforeEach(() => {
    vi.mocked(listDatasets).mockReset().mockResolvedValue(DATASETS)
    vi.mocked(listReports).mockReset().mockResolvedValue([])
    vi.mocked(runQuery).mockReset().mockResolvedValue(RESULT)
    vi.mocked(deleteReport).mockReset().mockResolvedValue(undefined)
    vi.mocked(createReport).mockReset()
    vi.mocked(updateReport).mockReset()
    vi.mocked(downloadCsv).mockReset()
    vi.mocked(notify.error).mockReset()
    vi.mocked(notify.success).mockReset()
    vi.spyOn(toast, 'error').mockClear()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })
}
