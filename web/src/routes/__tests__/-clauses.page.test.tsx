// The Clauses page as a whole: the shared frame (QA 2026-11-04 #17.1), the labelled search and
// filters (#18), Arabic, axe and the page's states. What scrolls is measured by journey 63. URL
// state, keyboard, search and changes have test files of their own (`-clauses.*.test.tsx`).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: () => (opts: Record<string, unknown>) =>
      actual.createRoute({ getParentRoute: () => actual.createRootRoute(), path: '/clauses', ...opts } as never),
  }
})
vi.mock('@/api/clauses', () => ({
  listClauses: vi.fn(), getClause: vi.fn(), createClause: vi.fn(), patchClause: vi.fn(), deleteClause: vi.fn(),
  approveClause: vi.fn(), revokeClauseApproval: vi.fn(), getClauseVariations: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import { getClause, listClauses } from '@/api/clauses'
import { AXE_MODES, expectNoAxeViolations } from '@/test/axe'
import arCommon from '../../../public/locales/ar/common.json'
import {
  ELSEWHERE, httpError, LIABILITY, library, renderClauses, routeStaticData, rowNames, serve, signInAs,
} from './-clausesPage.fixtures'

beforeEach(() => {
  serve()
  signInAs('member')
})

afterEach(async () => {
  signInAs(undefined)
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('Clauses page: frame', () => {
  it('uses the shared page layout with no padding of its own, and is flush so its panes can scroll', async () => {
    await renderClauses()
    await screen.findByText('Indemnification — mutual')
    expect(routeStaticData).toMatchObject({ flush: true })
    expect(screen.getByTestId('page-layout').className).not.toMatch(/\bp-\d/)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Clauses' })).toBeInTheDocument()
    expect(screen.getByText('Approved wording your team can reuse in contracts.')).toBeInTheDocument()
  })

  it('swaps the filter column for the selects below 1241px (journey 63 measures it)', async () => {
    await renderClauses()
    await screen.findByText('Indemnification — mutual')
    expect(screen.getByTestId('clause-filter-nav').parentElement?.className).toMatch(/hidden .*min-\[1241px\]:flex/)
    expect(screen.getByTestId('clause-filter-selects').className).toContain('min-[1241px]:hidden')
  })
})

describe('Clauses page: names', () => {
  it('names the search box and both filters, and a library that fits stays a local search', async () => {
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Indemnification — mutual')
    const search = screen.getByRole('searchbox', { name: 'Search clauses' })
    expect(search).toHaveAttribute('placeholder', 'Search name, wording, tags…')
    expect(screen.getByRole('combobox', { name: 'Jurisdiction' })).toHaveTextContent('All jurisdictions')
    expect(screen.getByRole('combobox', { name: 'Tag' })).toHaveTextContent('All tags')
    await user.type(search, 'secret')
    expect(rowNames()).toEqual(['Confidentiality'])
    expect(listClauses).toHaveBeenCalledTimes(1)
    expect(listClauses).not.toHaveBeenCalledWith(expect.objectContaining({ q: expect.anything() }), expect.anything())
  })

  it('reads in Arabic, with no banned approval wording on the page', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    signInAs('admin')
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await screen.findAllByText('Limitation of liability')
    expect(screen.getByRole('heading', { level: 1, name: 'البنود' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'ابحث في البنود' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'الوسم' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'موافقة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^الموافق عليها/ })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/معتمد|اعتماد/)
  })

  it('keeps every Arabic clause string in the approval family', () => {
    expect(JSON.stringify(arCommon.clauses)).not.toMatch(/مُ?عتم|اعتماد/)
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    signInAs('admin')
    await renderClauses(`/clauses?clause=${LIABILITY}`, mode)
    await screen.findAllByText('Limitation of liability')
    await expectNoAxeViolations(document.body)
  })
})

describe('Clauses page: a clause that failed to load', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    vi.mocked(getClause).mockRejectedValue(httpError(500))
    await renderClauses(`/clauses?clause=${ELSEWHERE}`, mode)
    await screen.findByTestId('clause-detail-failed')
    await expectNoAxeViolations(document.body)
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    vi.mocked(getClause).mockRejectedValue(httpError(500))
    await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    const failed = await screen.findByTestId('clause-detail-failed')
    expect(failed).toHaveTextContent('تعذّر تحميل هذا.')
    expect(within(failed).getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument()
  })
})

describe('Clauses page: states', () => {
  it('shows six row skeletons, five nav skeletons, the detail skeleton and no count while the library loads', async () => {
    vi.mocked(listClauses).mockReturnValue(new Promise(() => {}))
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    expect(screen.getAllByTestId('clause-row-skeleton')).toHaveLength(6)
    expect(screen.getAllByTestId('clause-nav-skeleton')).toHaveLength(5)
    expect(screen.getByTestId('clause-detail-loading')).toBeInTheDocument()
    expect(screen.getByTestId('result-summary')).not.toHaveTextContent(/clause/i)
  })

  it('offers New clause in an empty library, which opens the dialog', async () => {
    serve([])
    const user = userEvent.setup()
    await renderClauses()
    const empty = await screen.findByTestId('clause-list-empty')
    expect(within(empty).getByRole('heading', { name: 'No clauses yet' })).toBeInTheDocument()
    await user.click(within(empty).getByRole('button', { name: 'New clause' }))
    expect(await screen.findByRole('dialog', { name: 'New clause' })).toBeInTheDocument()
  })

  it('shows Retry when the library fails, says no count, and Retry reads it again', async () => {
    const user = userEvent.setup()
    vi.mocked(listClauses).mockRejectedValueOnce(new Error('boom'))
    await renderClauses()
    const failed = await screen.findByTestId('clause-list-error')
    expect(screen.getByTestId('result-summary')).not.toHaveTextContent(/clause/i)
    expect(within(screen.getByTestId('clause-status')).getByRole('button', { name: 'All' })).toBeInTheDocument()
    await user.click(within(failed).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(rowNames()).toHaveLength(library().length))
    expect(screen.queryByTestId('clause-list-error')).toBeNull()
  })

  it('with no library a link is neither gone nor "none selected": the detail fails too, and its Retry reads the library', async () => {
    const user = userEvent.setup()
    vi.mocked(listClauses).mockRejectedValueOnce(new Error('boom'))
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await screen.findByTestId('clause-list-error')
    const failed = screen.getByTestId('clause-detail-failed')
    expect(screen.queryByText('No clause selected')).toBeNull()
    expect(screen.queryByText('This clause is no longer available.')).toBeNull()
    expect(getClause).not.toHaveBeenCalled()
    expect(router.state.location.search).toMatchObject({ clause: LIABILITY })
    await user.click(within(failed).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Limitation of liability' })).toBeInTheDocument()
    expect(getClause).not.toHaveBeenCalled()
  })

  it('shows the none-selected state in the detail, hidden on phones', async () => {
    await renderClauses()
    await screen.findByText('Indemnification — mutual')
    const pane = screen.getByRole('complementary', { name: 'Clause details' })
    expect(within(pane).getByRole('heading', { name: 'No clause selected' })).toBeInTheDocument()
    expect(pane.className).toContain('max-[900px]:hidden')
  })
})
