import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { formatDate } from '@/lib/formatters'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import type { Workspace } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'
import { WorkspaceSummaryCard } from '../WorkspaceSummaryCard'
import type { ReportsOverview } from '../useReportsOverview'
import { overviewOf } from './overviewFixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children, to, params, ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>{children}</a>
  ),
}))

// The gateway sends every int64 as a string.
const WS = [
  { id: 'a', name: 'Alpha', description: 'The first one', document_count: '4', member_count: '3', shared_with_count: '2', created_at: '2026-03-01T12:00:00Z' },
  { id: 'b', name: 'Bravo', document_count: '12', member_count: '1', shared_with_count: '0', created_at: '2026-01-15T12:00:00Z' },
  { id: 'c', name: 'Charlie', document_count: '6', member_count: '5', shared_with_count: '4', created_at: '2025-11-20T12:00:00Z' },
] as unknown as Workspace[]

const renderCard = (over: Partial<ReportsOverview> = {}) =>
  render(<WorkspaceSummaryCard overview={overviewOf({ workspaces: WS, ...over })} />)
/** The workspace names in row order. */
const names = () => within(screen.getAllByRole('rowgroup')[1]).getAllByRole('link').map((a) => a.textContent)
const sortHeader = (name: string) => screen.getByRole('button', { name })
const columnHeader = (name: string) => screen.getByRole('columnheader', { name })

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('WorkspaceSummaryCard', () => {
  it('names the card and what it summarises', () => {
    renderCard()
    expect(screen.getByRole('heading', { level: 2, name: 'Workspace summary' })).toBeInTheDocument()
    expect(screen.getByText('Documents, members and access per workspace')).toBeInTheDocument()
  })

  it('links to the Workspaces page from the header', () => {
    renderCard()
    expect(screen.getByRole('link', { name: 'Workspaces' })).toHaveAttribute('href', '/workspaces')
  })

  it('has the five columns, in order', () => {
    renderCard()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Workspace', 'Access', 'Documents', 'Members', 'Created'])
  })

  it('scrolls sideways inside the card below 640px', () => {
    renderCard()
    expect(screen.getByRole('table')).toHaveStyle({ minWidth: '640px' })
  })

  describe('rows', () => {
    it('sorts by documents, largest first, by default', () => {
      renderCard()
      expect(names()).toEqual(['Bravo', 'Charlie', 'Alpha'])
      expect(columnHeader('Documents')).toHaveAttribute('aria-sort', 'descending')
    })

    it('links each name to its workspace', () => {
      renderCard()
      expect(screen.getByRole('link', { name: 'Alpha' })).toHaveAttribute('href', '/workspaces/a')
      expect(screen.getByRole('link', { name: 'Charlie' })).toHaveAttribute('href', '/workspaces/c')
    })

    it('sets the direction of a name and a description from their own text', () => {
      renderCard({
        workspaces: [{ ...WS[0], name: 'المالية', description: 'الميزانية السنوية' } as Workspace],
      })
      expect(screen.getByRole('link', { name: 'المالية' }).closest('[dir]')).toHaveAttribute('dir', 'auto')
      expect(screen.getByText('الميزانية السنوية')).toHaveAttribute('dir', 'auto')
    })

    it('shows how people can reach a workspace with the shared badge', () => {
      renderCard()
      const rows = within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row')
      expect(rows[0]).toHaveTextContent('Private')
      expect(rows[1]).toHaveTextContent(/Shared\s*·\s*4/)
      expect(rows[2]).toHaveTextContent(/Shared\s*·\s*2/)
    })

    it('shows the counts as numbers, grouped, from the int64 strings', () => {
      renderCard({ workspaces: [{ ...WS[0], document_count: '12345', member_count: '1200' } as unknown as Workspace] })
      const row = within(screen.getAllByRole('rowgroup')[1]).getByRole('row')
      expect(within(row).getByText('12,345')).toBeInTheDocument()
      expect(within(row).getByText('1,200')).toBeInTheDocument()
    })

    it('shows the created date through the date formatter', () => {
      renderCard({ workspaces: [WS[0]] })
      expect(screen.getByText(formatDate(WS[0].created_at))).toBeInTheDocument()
    })

    it('reads a count that is not a number as none, not NaN', () => {
      const { container } = renderCard({ workspaces: [{ ...WS[0], document_count: 'abc', member_count: undefined } as unknown as Workspace] })
      expect(container.innerHTML).not.toMatch(/NaN/)
      expect(screen.getByTestId('ws-doc-bar')).toHaveStyle({ width: '0%' })
    })
  })

  describe('the Documents bar', () => {
    const widths = () => screen.getAllByTestId('ws-doc-bar').map((b) => b.style.width)

    it('is as wide as the count over the largest: 100% for the largest, 50% for half', () => {
      renderCard({
        workspaces: [
          { ...WS[0], id: 'x', document_count: '6' },
          { ...WS[1], id: 'y', document_count: '12' },
        ] as unknown as Workspace[],
      })
      // Rows are in the default order: largest first.
      expect(widths()).toEqual(['100%', '50%'])
    })

    it('is 0% for every row when every count is 0', () => {
      renderCard({ workspaces: WS.map((w) => ({ ...w, document_count: '0' })) as unknown as Workspace[] })
      expect(widths()).toEqual(['0%', '0%', '0%'])
    })

    it('is measured against the largest workspace, not the largest in view', () => {
      renderCard({ workspaces: WS })
      expect(widths()[0]).toBe('100%')
      expect(widths()[1]).toBe('50%')
    })

    it('is decorative: the count beside it carries the figure', () => {
      renderCard()
      expect(screen.getAllByTestId('ws-doc-bar')[0].parentElement).toHaveAttribute('aria-hidden', 'true')
    })
  })

  describe('sorting', () => {
    it('sorts by name from the Workspace header, and says so', async () => {
      renderCard()
      await userEvent.click(sortHeader('Workspace'))
      expect(names()).toEqual(['Alpha', 'Bravo', 'Charlie'])
      expect(columnHeader('Workspace')).toHaveAttribute('aria-sort', 'ascending')
      expect(columnHeader('Documents')).not.toHaveAttribute('aria-sort')
      await userEvent.click(sortHeader('Workspace'))
      expect(names()).toEqual(['Charlie', 'Bravo', 'Alpha'])
      expect(columnHeader('Workspace')).toHaveAttribute('aria-sort', 'descending')
    })

    // A number or a date sorts largest first on the first press (the most members, the newest).
    it('sorts by members, most first, then fewest first', async () => {
      renderCard()
      await userEvent.click(sortHeader('Members'))
      expect(columnHeader('Members')).toHaveAttribute('aria-sort', 'descending')
      expect(names()).toEqual(['Charlie', 'Alpha', 'Bravo'])
      await userEvent.click(sortHeader('Members'))
      expect(columnHeader('Members')).toHaveAttribute('aria-sort', 'ascending')
      expect(names()).toEqual(['Bravo', 'Alpha', 'Charlie'])
    })

    it('sorts by created date, newest first, then oldest first', async () => {
      renderCard()
      await userEvent.click(sortHeader('Created'))
      expect(columnHeader('Created')).toHaveAttribute('aria-sort', 'descending')
      expect(names()).toEqual(['Alpha', 'Bravo', 'Charlie'])
      await userEvent.click(sortHeader('Created'))
      expect(columnHeader('Created')).toHaveAttribute('aria-sort', 'ascending')
      expect(names()).toEqual(['Charlie', 'Bravo', 'Alpha'])
    })

    it('sorts by documents from the header, flipping the default', async () => {
      renderCard()
      await userEvent.click(sortHeader('Documents'))
      expect(columnHeader('Documents')).toHaveAttribute('aria-sort', 'ascending')
      expect(names()).toEqual(['Alpha', 'Charlie', 'Bravo'])
    })

    it('does not sort by Access', () => {
      renderCard()
      expect(screen.queryByRole('button', { name: 'Access' })).toBeNull()
    })

    it('sorts names in the language\'s order, not by code unit', async () => {
      renderCard({
        workspaces: [
          { ...WS[0], id: 'e', name: 'éclair' },
          { ...WS[1], id: 'z', name: 'Zed' },
          { ...WS[2], id: 'f', name: 'Fox' },
        ] as Workspace[],
      })
      await userEvent.click(sortHeader('Workspace'))
      expect(names()).toEqual(['éclair', 'Fox', 'Zed'])
    })
  })

  describe('states', () => {
    it('shows five skeleton rows while the workspaces load', () => {
      renderCard({ loading: { facets: false, workspaces: true }, workspaces: [] })
      expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
      expect(within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row')).toHaveLength(5)
      expect(screen.queryByRole('link', { name: 'Alpha' })).toBeNull()
    })

    it('shows an error with Retry, and none of the rows it still holds, when the workspaces failed', async () => {
      const refetchWorkspaces = vi.fn()
      const refetchFacets = vi.fn()
      renderCard({ error: { facets: false, workspaces: true }, refetchWorkspaces, refetchFacets })
      expect(screen.getByText("Couldn't load this.")).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Alpha' })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchWorkspaces).toHaveBeenCalledTimes(1)
      expect(refetchFacets).not.toHaveBeenCalled()
    })

    it('says there are no workspaces yet', () => {
      renderCard({ workspaces: [] })
      expect(screen.getByText('No workspaces yet.')).toBeInTheDocument()
      expect(screen.queryByText('Couldn\'t load this.')).toBeNull()
    })

    it('is not hidden by the facets failing: it does not read them', () => {
      renderCard({ error: { facets: true, workspaces: false }, unavailable: true })
      expect(names()).toEqual(['Bravo', 'Charlie', 'Alpha'])
    })
  })

  it('reads in Arabic with Latin digits', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderCard({ workspaces: [{ ...WS[1], document_count: '1234' } as unknown as Workspace] })
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      ['مساحة العمل', 'الوصول', 'المستندات', 'الأعضاء', 'تاريخ الإنشاء'],
    )
    const row = within(screen.getAllByRole('rowgroup')[1]).getByRole('row')
    expect(within(row).getByText('1,234')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'مساحات العمل' })).toHaveAttribute('href', '/workspaces')
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<WorkspaceSummaryCard overview={overviewOf({ workspaces: WS })} />, mode))
    await expectNoAxeViolations(container)
  })
})
