import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { OverviewKpis } from '../OverviewKpis'
import type { ReportsOverview } from '../useReportsOverview'
import { overviewOf } from './overviewFixtures'

// What the hook reports for two workspaces ('4' documents shared with 2 people, '12' private: the
// gateway sends int64s as strings, summed and counted by the hook) and a lifecycle of 3 drafts and 2
// in review in a library of 16.
const LOADED: Partial<ReportsOverview> = {
  kpis: { documents: 16, workspaces: 2, shared: 1, private: 1, drafts: 3, inReview: 2 },
  lifecycleTotal: 16,
}
const FACETS_DOWN = { loading: { facets: false, workspaces: false }, error: { facets: true, workspaces: false } }

const renderKpis = (over: Partial<ReportsOverview> = {}) => render(<div><OverviewKpis overview={overviewOf({ ...LOADED, ...over })} /></div>)
const card = (name: string | RegExp) => screen.getByRole('group', { name })
const hintOf = (name: string) => within(card(name)).getByTestId('kpi-hint')

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('OverviewKpis', () => {
  it('shows the four figures with their notes', () => {
    renderKpis()
    expect(card('Documents: 16, Across 2 workspaces')).toBeInTheDocument()
    expect(card('Workspaces: 2, 1 shared · 1 private')).toBeInTheDocument()
    expect(card('Drafts: 3, 19% of documents')).toBeInTheDocument()
    expect(card('Awaiting approval: 2, Documents in review')).toBeInTheDocument()
  })

  it('uses the singular for one workspace', () => {
    renderKpis({ kpis: { documents: 4, workspaces: 1, shared: 0, private: 1, drafts: 0, inReview: 0 } })
    expect(card('Documents: 4, Across 1 workspace')).toBeInTheDocument()
    expect(card('Workspaces: 1, 0 shared · 1 private')).toBeInTheDocument()
  })

  it('says so when there are no drafts and when nothing is in review', () => {
    renderKpis({ kpis: { documents: 16, workspaces: 2, shared: 1, private: 1, drafts: 0, inReview: 0 } })
    expect(card('Drafts: 0, No drafts')).toBeInTheDocument()
    expect(card('Awaiting approval: 0, Nothing in review')).toBeInTheDocument()
  })

  it('reads every document as a draft as 100%', () => {
    renderKpis({ kpis: { documents: 5, workspaces: 1, shared: 0, private: 1, drafts: 5, inReview: 0 }, lifecycleTotal: 5 })
    expect(card('Drafts: 5, 100% of documents')).toBeInTheDocument()
  })

  // Review Focus 3: a tenant with nothing yet is four zeros, never NaN, never "unavailable".
  it('shows four zeros for a brand-new tenant, with no NaN and no failed or loading card', () => {
    const { container } = renderKpis({
      kpis: { documents: 0, workspaces: 0, shared: 0, private: 0, drafts: 0, inReview: 0 },
      lifecycleTotal: 0,
    })
    expect(card('Documents: 0, Across 0 workspaces')).toBeInTheDocument()
    expect(card('Workspaces: 0, 0 shared · 0 private')).toBeInTheDocument()
    expect(card('Drafts: 0, No drafts')).toBeInTheDocument()
    expect(card('Awaiting approval: 0, Nothing in review')).toBeInTheDocument()
    expect(screen.queryByTestId('kpi-failed')).toBeNull()
    expect(screen.queryByTestId('kpi-skeleton')).toBeNull()
    expect(container.textContent).not.toMatch(/NaN|Infinity|undefined/)
  })

  it('does not divide by a lifecycle total of zero', () => {
    const { container } = renderKpis({ kpis: { documents: 3, workspaces: 1, shared: 0, private: 1, drafts: 0, inReview: 0 }, lifecycleTotal: 0 })
    expect(card('Drafts: 0, No drafts')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/NaN|Infinity/)
  })

  describe('while a source loads', () => {
    it('puts the skeleton on the two facet cards only while the facets load', () => {
      renderKpis({
        kpis: { documents: 16, workspaces: 2, shared: 1, private: 1 },
        loading: { facets: true, workspaces: false },
      })
      expect(screen.getAllByTestId('kpi-skeleton')).toHaveLength(2)
      expect(within(screen.getByRole('group', { name: 'Drafts' })).getByTestId('kpi-skeleton')).toBeInTheDocument()
      expect(within(screen.getByRole('group', { name: 'Awaiting approval' })).getByTestId('kpi-skeleton')).toBeInTheDocument()
      expect(card('Documents: 16, Across 2 workspaces')).toBeInTheDocument()
      expect(card('Workspaces: 2, 1 shared · 1 private')).toBeInTheDocument()
    })

    it('puts the skeleton on the two workspace cards only while the workspaces load', () => {
      renderKpis({ kpis: { drafts: 3, inReview: 2 }, loading: { facets: false, workspaces: true } })
      expect(screen.getAllByTestId('kpi-skeleton')).toHaveLength(2)
      expect(within(screen.getByRole('group', { name: 'Documents' })).getByTestId('kpi-skeleton')).toBeInTheDocument()
      expect(within(screen.getByRole('group', { name: 'Workspaces' })).getByTestId('kpi-skeleton')).toBeInTheDocument()
      expect(card('Drafts: 3, 19% of documents')).toBeInTheDocument()
    })
  })

  describe('when a source fails', () => {
    it('fails exactly the two facet cards when the facets fail, and the workspace cards keep their numbers', () => {
      renderKpis({ ...FACETS_DOWN, kpis: { documents: 16, workspaces: 2, shared: 1, private: 1 } })
      expect(screen.getAllByTestId('kpi-failed')).toHaveLength(2)
      expect(within(card('Drafts: unavailable')).getByTestId('kpi-failed')).toBeInTheDocument()
      expect(within(card('Awaiting approval: unavailable')).getByTestId('kpi-failed')).toBeInTheDocument()
      expect(card('Documents: 16, Across 2 workspaces')).toBeInTheDocument()
      expect(card('Workspaces: 2, 1 shared · 1 private')).toBeInTheDocument()
    })

    it('fails the facet cards even if a stale payload left a number behind', () => {
      renderKpis({ ...FACETS_DOWN })
      expect(card('Drafts: unavailable')).toBeInTheDocument()
      expect(card('Awaiting approval: unavailable')).toBeInTheDocument()
    })

    it('fails exactly the two workspace cards when the workspaces fail, and the facet cards keep theirs', () => {
      renderKpis({
        error: { facets: false, workspaces: true },
        kpis: { drafts: 3, inReview: 2 },
      })
      expect(screen.getAllByTestId('kpi-failed')).toHaveLength(2)
      expect(within(card('Documents: unavailable')).getByTestId('kpi-failed')).toBeInTheDocument()
      expect(within(card('Workspaces: unavailable')).getByTestId('kpi-failed')).toBeInTheDocument()
      expect(card('Drafts: 3, 19% of documents')).toBeInTheDocument()
      expect(card('Awaiting approval: 2, Documents in review')).toBeInTheDocument()
    })

    it('fails the workspace cards, and does not wait forever, when a document count is not a number', () => {
      renderKpis({ kpis: { drafts: 3, inReview: 2 } })
      expect(screen.getAllByTestId('kpi-failed')).toHaveLength(2)
      expect(screen.queryByTestId('kpi-skeleton')).toBeNull()
    })

    it('replaces the strip with one ErrorState whose Retry refetches both sources', async () => {
      const refetchFacets = vi.fn()
      const refetchWorkspaces = vi.fn()
      renderKpis({
        error: { facets: true, workspaces: true },
        kpis: {},
        refetchFacets,
        refetchWorkspaces,
      })
      expect(screen.getByText("Couldn't load the overview.")).toBeInTheDocument()
      expect(screen.queryAllByRole('group')).toHaveLength(0)
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
      expect(refetchFacets).toHaveBeenCalledTimes(1)
      expect(refetchWorkspaces).toHaveBeenCalledTimes(1)
    })
  })

  it('fails the facet cards with "Too many documents to chart" when the search service stripped the facets', () => {
    renderKpis({ unavailable: true, kpis: { documents: 1_200_000, workspaces: 2, shared: 1, private: 1 } })
    expect(screen.getAllByTestId('kpi-failed')).toHaveLength(2)
    expect(hintOf('Drafts: unavailable')).toHaveTextContent('Too many documents to chart')
    expect(hintOf('Awaiting approval: unavailable')).toHaveTextContent('Too many documents to chart')
    expect(card('Documents: 1,200,000, Across 2 workspaces')).toBeInTheDocument()
  })

  it('names a failed card with the reason it failed', () => {
    renderKpis({ ...FACETS_DOWN })
    expect(hintOf('Drafts: unavailable')).toHaveTextContent('unable to load')
  })

  it('wraps in Arabic with Latin digits and the right plural forms', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderKpis({ kpis: { documents: 1234, workspaces: 2, shared: 1, private: 1, drafts: 3, inReview: 0 }, lifecycleTotal: 16 })
    expect(card('المستندات: 1,234, عبر مساحتَي عمل')).toBeInTheDocument()
    expect(card(/^مساحات العمل: 2, 1 مشتركة · 1 خاصة$/)).toBeInTheDocument()
    expect(card(/^المسودات: 3, .*19.*من المستندات$/)).toBeInTheDocument()
    expect(card('بانتظار الموافقة: 0, لا شيء قيد المراجعة')).toBeInTheDocument()
  })
})
