// The Reports page's Custom tab (QA 2026-11-04 #11, #17.1): the shared page frame, human field
// labels, the Dataset as the shared Select, date inputs with room for their calendar, time buckets
// read as "Sep 2026", KPI subtitles that wrap. The chart's own data is tested in chartData.test.ts
// (recharts draws nothing at jsdom's zero size). The tabs and the URL are in -reports.tabs.test.tsx,
// the two panels, the header actions and the member's page in -reports.panels.test.tsx.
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

import { listReports, runQuery } from '@/api/analytics'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../public/locales/ar/common.json'
import { renderReports, resetReportsApi } from './-reportsRoute'

beforeEach(resetReportsApi)

afterEach(async () => {
  // Unmount first: with the page still up, clearing the user remounts it without the tabs, outside act.
  cleanup()
  useAuthStore.setState({ user: null })
  await act(async () => { await i18n.changeLanguage('en') })
})

/** The builder, the way a link to it opens it: an owner on `?tab=custom`. */
async function renderPage() {
  await renderReports('/reports?tab=custom')
  await screen.findByRole('button', { name: 'Item type' })
}

describe('Reports — frame (#17.1)', () => {
  // Journey 62 measures the title's x against Workspaces: `Tabs` wraps the layout, so "the first
  // element" no longer shows it (PF-4).
  it('uses the shared page layout and adds no padding of its own (the shell pads every page)', async () => {
    await renderPage()
    const layout = screen.getByTestId('page-layout')
    expect(layout.className).not.toMatch(/\bp-\d/)
    expect(within(layout).getByRole('heading', { level: 1, name: 'Reports' })).toBeInTheDocument()
  })
})

describe('Reports — builder (#11)', () => {
  it('labels fields for people, and says what Item type and Document class are', async () => {
    await renderPage()
    for (const name of ['Document class', 'Item type', 'File format', 'Storage region', 'Workspace', 'Month created']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    expect(screen.queryByText(/Workspace id|Mime type|Region pin|Doc type|Total size bytes/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Item type' })).toHaveAttribute('title', 'Whether the item is a file, a note or a wiki page')
    expect(screen.getByRole('button', { name: 'Document class' })).toHaveAttribute(
      'title', 'The category automatic classification gave the document, such as invoice or contract',
    )
    // Measures: the count is named after the dataset.
    expect(screen.getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Total size' })).toBeInTheDocument()
  })

  it('picks the Dataset with the shared Select, named after the datasets', async () => {
    const user = userEvent.setup()
    await renderPage()
    const dataset = screen.getByRole('combobox', { name: 'Dataset' })
    expect(dataset).toHaveTextContent('Documents')
    expect(document.querySelector('select')).toBeNull()
    await user.click(dataset)
    await user.click(await screen.findByRole('option', { name: 'Tasks' }))
    expect(screen.getByRole('combobox', { name: 'Dataset' })).toHaveTextContent('Tasks')
    expect(screen.getByRole('button', { name: 'Assignee' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tasks' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('stacks the From and To dates at full width, so their calendar buttons are never clipped', async () => {
    await renderPage()
    const from = screen.getByLabelText('From')
    const to = screen.getByLabelText('To')
    expect(from).toHaveAttribute('type', 'date')
    expect(from).toHaveClass('w-full')
    expect(to).toHaveClass('w-full')
    expect(from.closest('[data-testid="report-dates"]')).toHaveClass('grid', 'grid-cols-1')
  })

  it('a filter row picks its field with the shared Select', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    expect(screen.getByRole('combobox', { name: 'Filter field' })).toHaveTextContent('Document class')
  })

  it('offers storage by file format, not by the look-alike item type', async () => {
    await renderPage()
    expect(screen.getByRole('button', { name: 'Storage by file format' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Storage by type' })).not.toBeInTheDocument()
  })
})

describe('Reports — result (#11)', () => {
  beforeEach(() => {
    // The service orders by the measure, descending.
    vi.mocked(runQuery).mockResolvedValue({
      columns: ['created_month', 'count'],
      rows: [['2026-09', 7], ['2026-06', 2]],
    })
  })

  it('reads months as "Sep 2026" in time order, with human headers, and wraps the KPI subtitles', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole('button', { name: 'Uploads per month' }))
    const table = await screen.findByTestId('result-table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Month created', 'Documents'])
    expect(within(table).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['Jun 20262', 'Sep 20267'])
    expect(screen.getByRole('heading', { level: 2, name: 'Documents by Month created' })).toBeInTheDocument()
    expect(screen.getByText('2 rows')).toBeInTheDocument()

    const top = screen.getByText('Largest group').parentElement as HTMLElement
    expect(within(top).getByText('Sep 2026')).toBeInTheDocument()
    const sub = within(top).getByText('7 · 78% of the total')
    expect(sub).toHaveClass('line-clamp-2')
    expect(sub).not.toHaveClass('truncate')
    expect(screen.getByText('Distinct values of Month created')).toHaveClass('line-clamp-2')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const user = userEvent.setup()
    await renderReports('/reports?tab=custom')
    await user.click(await screen.findByRole('button', { name: 'عمليات الرفع شهريًا' }))
    const table = await screen.findByTestId('result-table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['شهر الإنشاء', 'المستندات'])
    await waitFor(() => expect(screen.getByText('صفّان')).toBeInTheDocument())
  })
})

describe('Reports — saved reports', () => {
  it('opens (and runs) a saved report, and names its delete button after it', async () => {
    vi.mocked(listReports).mockResolvedValue([{
      id: 'r-1', name: 'Monthly uploads', description: '', chart_type: 'line',
      query: { dataset: 'documents', dimensions: ['created_month'], measures: ['count'] },
      schedule_enabled: false, schedule_cron: '', schedule_interval_minutes: 0, channels: [],
      created_by: 'u-1', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
    }])
    vi.mocked(runQuery).mockResolvedValue({ columns: ['created_month', 'count'], rows: [['2026-09', 7]] })
    const user = userEvent.setup()
    await renderPage()
    await user.click(await screen.findByTestId('report-item-r-1'))
    expect(runQuery).toHaveBeenCalledWith(
      { dataset: 'documents', dimensions: ['created_month'], measures: ['count'] },
      { suppressErrorToast: true },
    )
    expect(await screen.findByText('1 row')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete report ⁨Monthly uploads⁩' })).toBeInTheDocument()
  })
})

describe('Reports — axe', () => {
  it.each(AXE_MODES)('the builder before a run has no axe violations in %s', async (mode) => {
    await renderReports('/reports?tab=custom', 'owner', (page) => inMode(<>{page}</>, mode))
    await screen.findByRole('button', { name: 'Item type' })
    await expectNoAxeViolations(document.body)
  })
})
