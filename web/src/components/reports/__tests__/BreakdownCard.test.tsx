import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { Slice } from '@/components/dashboard/metrics'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { BreakdownCard } from '../BreakdownCard'
import type { ReportsOverview } from '../useReportsOverview'
import { overviewOf, workspace } from './overviewFixtures'

// Ten workspaces (the gateway sends the counts as strings): 355 documents, the last two (5 and 2)
// folded into "Other" after the first eight.
const COUNTS = [100, 80, 60, 40, 30, 20, 10, 8, 5, 2]
const WORKSPACES = COUNTS.map((n, i) => workspace({ id: `w${i}`, name: `Space ${i + 1}`, document_count: String(n) as never }))
const slice = (key: string, label: string, value: number, total: number): Slice => ({ key, label, value, share: value / total })

// 120 documents: five types holding 100, so 20 are others. 90 documents: five contributors holding 70.
const TYPES = [['pdf', 'PDF', 40], ['docx', 'Word', 25], ['xlsx', 'Excel', 15], ['png', 'PNG', 12], ['txt', 'Text', 8]] as const
const PEOPLE = [['ann', 'Ann', 30], ['bob', 'Bob', 20], ['cy', 'Cy', 10], ['di', 'Di', 6], ['ed', 'Ed', 4]] as const
const FULL: Partial<ReportsOverview> = {
  workspaces: WORKSPACES,
  fileTypes: TYPES.map(([k, l, v]) => slice(k, l, v, 120)),
  fileTypesTotal: 120,
  contributors: PEOPLE.map(([k, l, v]) => slice(k, l, v, 90)),
  contributorsTotal: 90,
}

const renderCard = (over: Partial<ReportsOverview> = {}) => render(<BreakdownCard overview={overviewOf({ ...FULL, ...over })} />)
const pick = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const items = () => screen.getAllByRole('listitem')
/** The sentence assistive technology gets for a row's figure: "100 documents, 28%". */
const figure = (li: HTMLElement) => /^([\d,]+) documents?, (\d+)%$/.exec(li.querySelector('.sr-only')?.textContent ?? '')

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('BreakdownCard', () => {
  it('names the card and its group control', () => {
    renderCard()
    expect(screen.getByRole('heading', { level: 2, name: 'Breakdown' })).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Group by' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Workspace', 'File type', 'Contributor'])
  })

  it('opens on Workspace, pressed', () => {
    renderCard()
    expect(screen.getByRole('button', { name: 'Workspace' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'File type' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Contributor' })).toHaveAttribute('aria-pressed', 'false')
  })

  describe('by workspace', () => {
    it('lists the top eight and folds the rest into "Other", which closes the list at the group total', () => {
      renderCard()
      const rows = items()
      expect(rows).toHaveLength(9)
      expect(within(rows[0]).getByText('Space 1')).toBeInTheDocument()
      expect(within(rows[7]).getByText('Space 8')).toBeInTheDocument()
      expect(within(rows[8]).getByText('Other')).toBeInTheDocument()
      expect(figure(rows[8])?.[1]).toBe('7')
      const sum = rows.reduce((n, li) => n + Number(figure(li)?.[1].replace(/,/g, '')), 0)
      expect(sum).toBe(355)
    })

    it('says the share is of the group\'s own documents', () => {
      renderCard()
      expect(screen.getByText('Share of the 355 documents')).toBeInTheDocument()
    })

    it('sorts the workspaces by their documents, not their order in the list', () => {
      renderCard({ workspaces: [...WORKSPACES].reverse() })
      expect(within(items()[0]).getByText('Space 1')).toBeInTheDocument()
    })

    it('adds no "Other" row for eight workspaces or fewer', () => {
      renderCard({ workspaces: WORKSPACES.slice(0, 8) })
      expect(items()).toHaveLength(8)
      expect(screen.queryByText('Other')).toBeNull()
    })

    it('leaves a workspace with no documents out, and reads a count that is not a number as none', () => {
      const { container } = renderCard({
        workspaces: [
          workspace({ id: 'a', name: 'Full', document_count: '4' as never }),
          workspace({ id: 'b', name: 'Empty', document_count: '0' as never }),
          workspace({ id: 'c', name: 'Broken', document_count: 'abc' as never }),
        ],
      })
      expect(items()).toHaveLength(1)
      expect(screen.getByText('Share of the 4 documents')).toBeInTheDocument()
      expect(container.innerHTML).not.toMatch(/NaN/)
    })

    it('sets the direction of a workspace name from its own text', () => {
      renderCard({ workspaces: [workspace({ id: 'a', name: 'المالية', document_count: '3' as never })] })
      expect(screen.getByText('المالية')).toHaveAttribute('dir', 'auto')
    })
  })

  describe('by file type and by contributor', () => {
    it('switches to the top five file types and "Other" from the facet total, without refetching', async () => {
      const refetchFacets = vi.fn()
      const refetchWorkspaces = vi.fn()
      renderCard({ refetchFacets, refetchWorkspaces })
      await pick('File type')
      expect(screen.getByRole('button', { name: 'File type' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: 'Workspace' })).toHaveAttribute('aria-pressed', 'false')
      const rows = items()
      expect(rows.map((li) => li.querySelector('span[title]')?.textContent)).toEqual(['PDF', 'Word', 'Excel', 'PNG', 'Text', 'Other'])
      expect(figure(rows[5])?.[1]).toBe('20')
      expect(screen.getByText('Share of the 120 documents')).toBeInTheDocument()
      expect(refetchFacets).not.toHaveBeenCalled()
      expect(refetchWorkspaces).not.toHaveBeenCalled()
    })

    it('switches to the top five contributors and "Other" from the contributors total', async () => {
      renderCard()
      await pick('Contributor')
      const rows = items()
      expect(rows.map((li) => li.querySelector('span[title]')?.textContent)).toEqual(['Ann', 'Bob', 'Cy', 'Di', 'Ed', 'Other'])
      expect(figure(rows[5])?.[1]).toBe('20')
      expect(screen.getByText('Share of the 90 documents')).toBeInTheDocument()
    })

    it('goes back to the workspaces', async () => {
      renderCard()
      await pick('Contributor')
      await pick('Workspace')
      expect(items()).toHaveLength(9)
      expect(screen.getByText('Share of the 355 documents')).toBeInTheDocument()
    })

    it('adds no "Other" row when the five types are every document', async () => {
      renderCard({ fileTypesTotal: 100 })
      await pick('File type')
      expect(items()).toHaveLength(5)
    })
  })

  describe('with no documents', () => {
    it.each(['Workspace', 'File type', 'Contributor'])('says "No documents yet." by %s, with no bar and no NaN', async (group) => {
      const { container } = renderCard({
        workspaces: [workspace({ id: 'a', name: 'Default', document_count: '0' as never })],
        fileTypes: [], fileTypesTotal: 0, contributors: [], contributorsTotal: 0,
      })
      await pick(group)
      expect(screen.getByText('No documents yet.')).toBeInTheDocument()
      expect(screen.queryAllByRole('listitem')).toHaveLength(0)
      expect(container.innerHTML).not.toMatch(/NaN|Infinity/)
      expect(screen.queryByText(/Share of the/)).toBeNull()
    })

    it('says "No documents yet." for a tenant with no workspaces', () => {
      renderCard({ workspaces: [] })
      expect(screen.getByText('No documents yet.')).toBeInTheDocument()
    })
  })

  describe('when a source fails', () => {
    it('shows the Workspace group an error with Retry for the workspaces, while File type still renders', async () => {
      const refetchWorkspaces = vi.fn()
      const refetchFacets = vi.fn()
      renderCard({ error: { facets: false, workspaces: true }, refetchWorkspaces, refetchFacets })
      expect(screen.getByText("Couldn't load this.")).toBeInTheDocument()
      expect(screen.queryAllByRole('listitem')).toHaveLength(0)
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchWorkspaces).toHaveBeenCalledTimes(1)
      expect(refetchFacets).not.toHaveBeenCalled()
      // The control is still there to leave the failed group.
      await pick('File type')
      expect(items()).toHaveLength(6)
    })

    it('shows File type and Contributor an error with Retry for the facets, while Workspace still renders', async () => {
      const refetchFacets = vi.fn()
      renderCard({ error: { facets: true, workspaces: false }, refetchFacets })
      expect(items()).toHaveLength(9)
      await pick('File type')
      expect(screen.getByText("Couldn't load this.")).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchFacets).toHaveBeenCalledTimes(1)
      await pick('Contributor')
      expect(screen.getByText("Couldn't load this.")).toBeInTheDocument()
    })

    it('says "Too many documents to chart" for File type and Contributor, not that there are none, when the facets are stripped', async () => {
      renderCard({ unavailable: true, fileTypes: [], fileTypesTotal: 0, contributors: [], contributorsTotal: 0 })
      expect(items()).toHaveLength(9)
      await pick('File type')
      expect(screen.getByText('Too many documents to chart')).toBeInTheDocument()
      expect(screen.queryByText('No documents yet.')).toBeNull()
      await pick('Contributor')
      expect(screen.getByText('Too many documents to chart')).toBeInTheDocument()
    })
  })

  describe('while a source loads', () => {
    it('is busy by workspace while the workspaces load, and by file type only while the facets do', async () => {
      const { rerender } = renderCard({ loading: { facets: false, workspaces: true }, workspaces: [] })
      expect(screen.getByRole('region', { name: 'Breakdown' })).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryAllByRole('listitem')).toHaveLength(0)
      await pick('File type')
      expect(screen.getByRole('region', { name: 'Breakdown' })).toHaveAttribute('aria-busy', 'false')
      expect(items()).toHaveLength(6)
      rerender(<BreakdownCard overview={overviewOf({ ...FULL, loading: { facets: true, workspaces: false } })} />)
      expect(screen.getByRole('region', { name: 'Breakdown' })).toHaveAttribute('aria-busy', 'true')
    })
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderCard()
    expect(screen.getByRole('group', { name: 'التجميع حسب' })).toBeInTheDocument()
    expect(screen.getByText('النسبة من إجمالي 355 مستندًا')).toBeInTheDocument()
    expect(screen.getByText('أخرى')).toBeInTheDocument()
    await pick('نوع الملف')
    expect(screen.getByText('النسبة من إجمالي 120 مستندًا')).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<BreakdownCard overview={overviewOf(FULL)} />, mode))
    await expectNoAxeViolations(container)
  })
})
