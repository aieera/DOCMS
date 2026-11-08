import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { Slice } from '@/components/dashboard/metrics'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Workspace } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'
import { ReportsOverviewPanel } from '../ReportsOverview'
import type { ReportsOverview } from '../useReportsOverview'
import { NOW, monthPoints, overviewOf } from './overviewFixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children, to, params, ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>{children}</a>
  ),
}))

const slice = (key: string, label: string, value: number, total: number): Slice => ({ key, label, value, share: value / total })
const WORKSPACES = [
  { id: 'a', name: 'Finance', description: 'Budgets', document_count: '9', member_count: '3', shared_with_count: '2', created_at: '2026-03-01T12:00:00Z' },
  { id: 'b', name: 'Legal', document_count: '3', member_count: '1', shared_with_count: '0', created_at: '2026-01-15T12:00:00Z' },
] as unknown as Workspace[]

// 12 documents in a library of two workspaces, six months of them added (the 6m range).
const FULL: Partial<ReportsOverview> = {
  range: '6m',
  activity: monthPoints('2026-10', [1, 0, 2, 6, 2, 1]),
  lifecycle: [slice('draft', 'Draft', 7, 12), slice('active', 'Active', 5, 12)],
  lifecycleTotal: 12,
  fileTypes: [slice('pdf', 'PDF', 8, 12), slice('docx', 'Word', 4, 12)],
  fileTypesTotal: 12,
  contributors: [slice('ann', 'Ann', 12, 12)],
  contributorsTotal: 12,
  workspaces: WORKSPACES,
  kpis: { documents: 12, workspaces: 2, shared: 1, private: 1, drafts: 7, inReview: 0 },
}
const renderPanel = (over: Partial<ReportsOverview> = {}) =>
  render(<ReportsOverviewPanel overview={overviewOf({ ...FULL, ...over })} />)
const region = (name: string) => screen.getByRole('region', { name })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('ReportsOverviewPanel', () => {
  it('lays the cards out on a twelve-column grid: four KPIs, then two pairs of cards', () => {
    renderPanel()
    const grid = region('Documents added').parentElement?.parentElement as HTMLElement
    expect(grid).toHaveClass('grid', 'grid-cols-12', 'gap-4')

    for (const kpi of [/^Documents:/, /^Workspaces:/, /^Drafts:/, /^Awaiting approval:/]) {
      const cell = screen.getByRole('group', { name: kpi }).parentElement as HTMLElement
      expect(cell.parentElement).toBe(grid)
      expect(cell).toHaveClass('col-span-12', 'shell:col-span-6', 'wide:col-span-3')
    }
    const spans: Array<[string, string]> = [
      ['Documents added', 'wide:col-span-8'],
      ['Highlights', 'wide:col-span-4'],
      // Side by side only once the table's 640px fits beside Breakdown (journey 64 measures it).
      ['Breakdown', 'min-[1401px]:col-span-5'],
      ['Workspace summary', 'min-[1401px]:col-span-7'],
    ]
    for (const [name, wide] of spans) {
      const cell = region(name).parentElement as HTMLElement
      expect(cell.parentElement).toBe(grid)
      expect(cell).toHaveClass('col-span-12', wide)
    }
    // A long table beside it must not stretch Breakdown into a tall blank card.
    expect(region('Breakdown').parentElement).toHaveClass('min-[1401px]:self-start')
  })

  it('shows every card with its data', () => {
    renderPanel()
    expect(screen.getByRole('group', { name: 'Documents: 12, Across 2 workspaces' })).toBeInTheDocument()
    expect(within(region('Documents added')).getByRole('img', {
      name: '12 documents added from May 2026 to Oct 2026; busiest month Aug 2026',
    })).toBeInTheDocument()
    expect(within(region('Highlights')).getAllByRole('listitem').length).toBeGreaterThan(0)
    expect(within(region('Breakdown')).getAllByRole('listitem')).toHaveLength(2)
    expect(within(region('Workspace summary')).getByRole('link', { name: 'Finance' })).toHaveAttribute('href', '/workspaces/a')
  })

  it('names the months of the range in the Documents added subtitle', () => {
    renderPanel()
    expect(screen.getByText('Indexed documents per month, May – Oct 2026')).toBeInTheDocument()
  })

  describe('the Documents added card follows the facets', () => {
    it('is loading while they load', () => {
      renderPanel({ loading: { facets: true, workspaces: false }, activity: [] })
      expect(region('Documents added')).toHaveAttribute('aria-busy', 'true')
    })

    it('fails with Retry for the facets when they failed', async () => {
      const refetchFacets = vi.fn()
      renderPanel({ error: { facets: true, workspaces: false }, refetchFacets })
      const card = region('Documents added')
      expect(within(card).getByText("Couldn't load this.")).toBeInTheDocument()
      await userEvent.click(within(card).getByRole('button', { name: 'Retry' }))
      expect(refetchFacets).toHaveBeenCalledTimes(1)
    })

    it('says there are too many documents to chart when the facets were stripped', () => {
      renderPanel({ unavailable: true, activity: [] })
      expect(within(region('Documents added')).getByText('Too many documents to chart')).toBeInTheDocument()
    })

    it('puts a failure before a stripped payload, and both before loading', () => {
      renderPanel({ error: { facets: true, workspaces: false }, unavailable: true, loading: { facets: true, workspaces: false } })
      expect(within(region('Documents added')).getByText("Couldn't load this.")).toBeInTheDocument()
    })
  })

  it('keeps the cards on the other source alive when one source fails', () => {
    renderPanel({ error: { facets: false, workspaces: true }, kpis: { drafts: 7, inReview: 0 } })
    expect(within(region('Documents added')).getByRole('img')).toBeInTheDocument()
    expect(within(region('Workspace summary')).getByText("Couldn't load this.")).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Drafts: 7, 58% of documents' })).toBeInTheDocument()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderPanel()
    expect(screen.getByRole('region', { name: 'المستندات المضافة' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'أبرز النقاط' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'التوزيع' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'ملخص مساحات العمل' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations with data (%s)', async (mode) => {
    const { container } = render(inMode(<ReportsOverviewPanel overview={overviewOf(FULL)} />, mode))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations while loading (%s)', async (mode) => {
    const { container } = render(inMode(
      <ReportsOverviewPanel overview={overviewOf({ loading: { facets: true, workspaces: true }, kpis: {} })} />,
      mode,
    ))
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('has no axe violations when both sources failed (%s)', async (mode) => {
    const { container } = render(inMode(
      <ReportsOverviewPanel overview={overviewOf({ error: { facets: true, workspaces: true }, kpis: {} })} />,
      mode,
    ))
    await expectNoAxeViolations(container)
  })
})
