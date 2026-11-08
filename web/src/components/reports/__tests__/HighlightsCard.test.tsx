import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { Slice } from '@/components/dashboard/metrics'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { HighlightsCard } from '../HighlightsCard'
import type { ReportsOverview } from '../useReportsOverview'
import { NOW, overviewOf, workspace, year } from './overviewFixtures'

const slice = (key: string, value: number): Slice => ({ key, label: key, value, share: 0 })
// The gateway sends int64 counts as strings.
const ws = (id: string, name: string, documents: number) =>
  workspace({ id, name, document_count: String(documents) as never })

// 10 documents added in the year, 8 of them in October 2026; 6 of 8 documents are drafts; one
// workspace holds 9 of the library's 10: one line for each of the three rows.
const FULL: Partial<ReportsOverview> = {
  activity: year({ 10: 2, 11: 8 }),
  lifecycle: [slice('draft', 6), slice('active', 2)],
  workspaces: [ws('a', 'Finance', 9), ws('b', 'Legal', 1)],
}
// Four months of one document each, a quarter of them approved, three workspaces of one: only the
// timing rule has anything to say.
const QUIET: Partial<ReportsOverview> = {
  activity: year({ 0: 1, 3: 1, 6: 1, 9: 1 }),
  lifecycle: [slice('active', 1), slice('retained', 3)],
  workspaces: [ws('a', 'Finance', 1), ws('b', 'Legal', 1), ws('c', 'HR', 1)],
}

const renderCard = (over: Partial<ReportsOverview> = {}) => render(<HighlightsCard overview={overviewOf({ ...FULL, ...over })} />)
const rows = () => within(screen.getByRole('list', { name: 'Highlights' })).getAllByRole('listitem')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(async () => {
  vi.useRealTimers()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('HighlightsCard', () => {
  it('names the card', () => {
    renderCard()
    expect(screen.getByRole('heading', { level: 2, name: 'Highlights' })).toBeInTheDocument()
    expect(screen.getByText('What stands out in this period')).toBeInTheDocument()
  })

  it('lets a long unbroken workspace name wrap, in the title and the note', () => {
    renderCard({ workspaces: [ws('a', 'x'.repeat(80), 9), ws('b', 'y'.repeat(80), 0)] })
    const lines = rows()[rows().length - 1].querySelectorAll('p')
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).toHaveClass('break-words')
  })

  it('lists timing, lifecycle and concentration, each a title over a note', () => {
    renderCard()
    const [timing, lifecycle, concentration] = rows()
    expect(timing).toHaveTextContent('Most documents arrived in October 2026')
    expect(timing).toHaveTextContent('8 of 10 documents.')
    expect(lifecycle).toHaveTextContent('75% of documents are drafts')
    expect(lifecycle).toHaveTextContent('6 of 8 documents.')
    expect(concentration).toHaveTextContent(/90% of the library is in .*Finance/)
    expect(concentration).toHaveTextContent('9 of 10 documents.')
    expect(rows()).toHaveLength(3)
  })

  it('gives each row a decorative icon tile', () => {
    renderCard()
    for (const row of rows()) {
      const tile = within(row).getByTestId('highlight-tile')
      expect(tile.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  })

  it('isolates a workspace name, in either script, inside its sentence', () => {
    renderCard({ workspaces: [ws('a', 'المالية', 9), ws('b', 'Legal', 1)] })
    expect(rows()[2].textContent).toContain('⁨المالية⁩')
  })

  it('shows "no documents were added" only when the facets answered and the period is empty', () => {
    renderCard({ activity: year({}) })
    expect(rows()[0]).toHaveTextContent('No documents were added in this period')
  })

  it('lists only the rows whose rule matched', () => {
    renderCard(QUIET)
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toHaveTextContent(/was the busiest month/)
  })

  describe('a source is down', () => {
    // The hook leaves the last facet payload in place when a refetch fails, and an empty series
    // beside workspace documents reads as "nothing was added": false while the facets are down.
    it.each([
      ['failed', { error: { facets: true, workspaces: false } }],
      ['stripped above a million documents', { unavailable: true }],
    ] as const)('drops the timing and lifecycle rows when the facets are %s, and keeps concentration', (_, down) => {
      renderCard({ ...down, activity: [], lifecycle: [] })
      expect(rows()).toHaveLength(1)
      expect(rows()[0]).toHaveTextContent(/of the library is in/)
      expect(screen.queryByText(/No documents were added/)).toBeNull()
    })

    it('does not trust a stale facet payload left behind by a failed refetch', () => {
      renderCard({ error: { facets: true, workspaces: false } })
      expect(rows()).toHaveLength(1)
      expect(rows()[0]).toHaveTextContent(/of the library is in/)
      expect(screen.queryByText(/documents are drafts/)).toBeNull()
      expect(screen.queryByText(/Most documents arrived/)).toBeNull()
    })

    it('keeps timing and lifecycle when the workspaces are down', () => {
      renderCard({ error: { facets: false, workspaces: true } })
      expect(rows()).toHaveLength(2)
      expect(rows()[0]).toHaveTextContent('Most documents arrived in October 2026')
      expect(rows()[1]).toHaveTextContent('75% of documents are drafts')
      expect(screen.queryByText(/of the library is in/)).toBeNull()
    })

    it('says "Highlights unavailable." with Retry when nothing is left and the facets are down', async () => {
      const refetchFacets = vi.fn()
      const refetchWorkspaces = vi.fn()
      renderCard({
        error: { facets: true, workspaces: false },
        workspaces: [ws('a', 'Finance', 3)],
        refetchFacets,
        refetchWorkspaces,
      })
      expect(screen.getByText('Highlights unavailable.')).toBeInTheDocument()
      expect(screen.queryByText('Nothing stands out in this period.')).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchFacets).toHaveBeenCalledTimes(1)
      expect(refetchWorkspaces).not.toHaveBeenCalled()
    })

    it('says it is unavailable, and retries the workspaces, when only they are down and nothing is left', async () => {
      const refetchFacets = vi.fn()
      const refetchWorkspaces = vi.fn()
      renderCard({
        error: { facets: false, workspaces: true },
        activity: [],
        lifecycle: [],
        refetchFacets,
        refetchWorkspaces,
      })
      expect(screen.getByText('Highlights unavailable.')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchWorkspaces).toHaveBeenCalledTimes(1)
      expect(refetchFacets).not.toHaveBeenCalled()
    })

    it('retries both when both are down', async () => {
      const refetchFacets = vi.fn()
      const refetchWorkspaces = vi.fn()
      renderCard({ error: { facets: true, workspaces: true }, refetchFacets, refetchWorkspaces })
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchFacets).toHaveBeenCalledTimes(1)
      expect(refetchWorkspaces).toHaveBeenCalledTimes(1)
    })

    it('says it is unavailable, not quiet, when the facets were stripped and nothing else is left', () => {
      renderCard({ unavailable: true, activity: [], lifecycle: [], workspaces: [ws('a', 'Finance', 3)] })
      expect(screen.getByText('Highlights unavailable.')).toBeInTheDocument()
    })
  })

  it('says nothing stands out, without Retry, when every source answered and no rule matched', () => {
    renderCard({ activity: [], lifecycle: [], workspaces: [] })
    expect(screen.getByText('Nothing stands out in this period.')).toBeInTheDocument()
    expect(screen.queryByText('Highlights unavailable.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  describe('while loading', () => {
    it.each([
      ['the facets', { loading: { facets: true, workspaces: false } }],
      ['the workspaces', { loading: { facets: false, workspaces: true } }],
    ] as const)('shows three skeleton rows while %s load', (_, loading) => {
      renderCard({ ...loading, activity: [], lifecycle: [], workspaces: [] })
      expect(screen.getAllByTestId('highlight-skeleton')).toHaveLength(3)
      expect(screen.getByRole('status')).toHaveTextContent('Loading Highlights')
      expect(screen.queryByText('Nothing stands out in this period.')).toBeNull()
      expect(screen.queryByText('Highlights unavailable.')).toBeNull()
      expect(screen.queryByRole('list', { name: 'Highlights' })).toBeNull()
    })
  })

  it('recomputes its sentences when the language changes', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    renderCard()
    expect(rows()[1]).toHaveTextContent('75% of documents are drafts')
    await act(async () => { await i18n.changeLanguage('ar') })
    const lifecycle = screen.getByRole('list', { name: 'أبرز النقاط' }).querySelectorAll('li')[1]
    expect(lifecycle.textContent).toMatch(/من المستندات مسودات/)
    expect(lifecycle.textContent).toMatch(/6 مستندات من إجمالي 8/)
    expect(lifecycle.textContent).not.toMatch(/[٠-٩]/)
    expect(lifecycle.textContent).not.toMatch(/drafts/)
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<HighlightsCard overview={overviewOf(FULL)} />, mode))
    await expectNoAxeViolations(container)
  })
})
