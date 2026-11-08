// The Clauses page's URL: filters and the selected clause are links (`?jurisdiction=&tag=&status=&clause=`),
// every change replaces the entry, and a clause the link names may be gone or beyond the first 200
// (Review Focus 1).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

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

// `can('clauses.category')` is off in the shipped map; one test flips it here.
const capability = vi.hoisted(() => ({ category: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'clauses.category' ? capability.category : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode }) => (can(p.cap) ? p.children : null),
  }
})

import { getClause } from '@/api/clauses'
import { notify } from '@/lib/notify'
import {
  ELSEWHERE, GOVERNING, INDEMNITY, LIABILITY, clause, detailHeading, httpError, library, renderClauses, rowNames, rowOf,
  serve, signInAs, urlOf,
} from './-clausesPage.fixtures'

const segment = (name: RegExp) => within(screen.getByTestId('clause-status')).getByRole('button', { name })

beforeEach(() => {
  capability.category = false
  serve()
  signInAs('member')
  vi.mocked(notify.error).mockClear()
})
afterEach(() => signInAs(undefined))

describe('Clauses page: filters in the URL', () => {
  it('applies a link: the filters, the pressed nav item and segment, and the clause it names', async () => {
    await renderClauses(`/clauses?jurisdiction=US-CA&status=approved&clause=${INDEMNITY}`)
    await detailHeading('Indemnification — mutual')
    expect(rowNames()).toEqual(['Indemnification — mutual'])
    expect(screen.getByTestId('clause-nav-jurisdiction-US-CA')).toHaveAttribute('aria-pressed', 'true')
    expect(segment(/^Approved/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'All clauses' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('a nav press writes its param with replace and combines with what is set; pressing it again clears it', async () => {
    const user = userEvent.setup()
    const router = await renderClauses('/clauses?status=approved')
    await screen.findByText('Governing law')
    const entries = router.history.length
    await user.click(screen.getByTestId('clause-nav-jurisdiction-US-CA'))
    await waitFor(() => expect(urlOf(router)).toEqual({ status: 'approved', jurisdiction: 'US-CA' }))
    expect(router.history.length).toBe(entries)
    expect(rowNames()).toEqual(['Indemnification — mutual'])
    await user.click(screen.getByTestId('clause-nav-jurisdiction-US-CA'))
    await waitFor(() => expect(urlOf(router)).toEqual({ status: 'approved' }))
    expect(router.history.length).toBe(entries)
  })

  it('a segment press writes `status` with replace, and All takes it off', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    const entries = router.history.length
    await user.click(segment(/^Draft/))
    await waitFor(() => expect(urlOf(router)).toEqual({ status: 'draft' }))
    expect(router.history.length).toBe(entries)
    expect(rowNames()).toEqual(['Limitation of liability', 'Confidentiality'])
    await user.click(segment(/^All/))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
  })

  it('the narrow selects write the same params', async () => {
    const user = userEvent.setup()
    const router = await renderClauses('/clauses?tag=indemnification')
    await screen.findByText('Governing law')
    await user.click(screen.getByRole('combobox', { name: 'Jurisdiction' }))
    await user.click(await screen.findByRole('option', { name: 'EU' }))
    await waitFor(() => expect(urlOf(router)).toEqual({ tag: 'indemnification', jurisdiction: 'EU' }))
    expect(rowNames()).toEqual(['Governing law'])
  })

  it('jurisdiction and tag combine with AND', async () => {
    await renderClauses('/clauses?jurisdiction=US-CA&tag=indemnification')
    await screen.findByText('Indemnification — mutual')
    expect(rowNames()).toEqual(['Indemnification — mutual'])
  })

  it('the segment counts honour jurisdiction and tag', async () => {
    await renderClauses('/clauses?jurisdiction=US-CA&tag=indemnification')
    await screen.findByText('Indemnification — mutual')
    expect(segment(/^All/)).toHaveAccessibleName('All, 1')
    expect(segment(/^Approved/)).toHaveAccessibleName('Approved, 1')
    expect(segment(/^Draft/)).toHaveAccessibleName('Draft, 0')
  })

  it('filters by the text of an all-digit tag', async () => {
    await renderClauses('/clauses?tag=2024')
    await screen.findByText('Indemnification — mutual')
    expect(rowNames()).toEqual(['Indemnification — mutual'])
  })

  it('reads the count of the rows on screen, and offers Clear filters only when something is set', async () => {
    const router = await renderClauses('/clauses?jurisdiction=US-CA')
    await screen.findByText('Limitation of liability')
    expect(screen.getByTestId('result-summary')).toHaveTextContent('2 clauses')
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'All clauses' }))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    expect(screen.getByTestId('result-summary')).toHaveTextContent('4 clauses')
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })

  it('ignores what a hand-edited link cannot mean, and a category while categories are off', async () => {
    const router = await renderClauses('/clauses?status=in_review&clause=not-a-uuid&category=hr')
    await screen.findByText('Governing law')
    expect(rowNames()).toHaveLength(library().length)
    expect(segment(/^All/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { name: 'No clause selected' })).toBeInTheDocument()
    expect(getClause).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
    await userEvent.setup().click(segment(/^Draft/))
    await waitFor(() => expect(urlOf(router)).toEqual({ status: 'draft' }))
  })
})

describe('Clauses page: categories, once the service serves them', () => {
  it('keeps a category link, filters by it, and the selects leave it alone', async () => {
    capability.category = true
    serve([clause({ id: GOVERNING, name: 'Governing law', category: 'Commercial' }), clause({ id: LIABILITY, name: 'Limitation of liability' })])
    const user = userEvent.setup()
    const router = await renderClauses('/clauses?category=Commercial')
    await screen.findByText('Governing law')
    expect(rowNames()).toEqual(['Governing law'])
    expect(screen.getByTestId('clause-nav-category-Commercial')).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('combobox', { name: 'Jurisdiction' }))
    await user.click(await screen.findByRole('option', { name: 'EU' }))
    await waitFor(() => expect(urlOf(router)).toEqual({ category: 'Commercial', jurisdiction: 'EU' }))
  })
})

describe('Clauses page: the selected clause', () => {
  it('selecting a row writes `clause` with replace and opens it; a reload of the link shows the same', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    const entries = router.history.length
    await user.click(rowOf('Governing law'))
    await waitFor(() => expect(urlOf(router)).toEqual({ clause: GOVERNING }))
    expect(router.history.length).toBe(entries)
    await detailHeading('Governing law')
    expect(rowOf('Governing law')).toHaveAttribute('aria-current', 'true')
    expect(getClause).not.toHaveBeenCalled()
  })

  it('reads a clause absent from the list once; a 404 says it is gone and drops the param', async () => {
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    expect(await screen.findByText('This clause is no longer available.')).toBeInTheDocument()
    expect(getClause).toHaveBeenCalledTimes(1)
    expect(getClause).toHaveBeenCalledWith(ELSEWHERE, { suppressErrorToast: true })
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    expect(screen.getByText('This clause is no longer available.')).toBeInTheDocument()
    expect(getClause).toHaveBeenCalledTimes(1)
  })

  it('stops saying a clause is gone once another one is picked and closed', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await screen.findByText('This clause is no longer available.')
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    await user.click(rowOf('Governing law'))
    await detailHeading('Governing law')
    expect(screen.queryByText('This clause is no longer available.')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    expect(screen.getByRole('heading', { name: 'No clause selected' })).toBeInTheDocument()
    expect(screen.queryByText('This clause is no longer available.')).toBeNull()
  })

  it.each([
    ['a 500', httpError(500)],
    ['a 403', httpError(403)],
    ['a network failure, which has no status', new Error('Network Error')],
  ])('keeps the link on %s: an error with Retry, not "gone", and no toast', async (_, failure) => {
    vi.mocked(getClause).mockRejectedValue(failure)
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    const failed = await screen.findByTestId('clause-detail-failed')
    expect(failed).toHaveTextContent("Couldn't load this.")
    expect(within(failed).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByText('This clause is no longer available.')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'No clause selected' })).toBeNull()
    expect(urlOf(router)).toEqual({ clause: ELSEWHERE })
    expect(getClause).toHaveBeenCalledTimes(1)
    expect(getClause).toHaveBeenCalledWith(ELSEWHERE, { suppressErrorToast: true })
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('Retry loads the clause, and the param survives', async () => {
    vi.mocked(getClause).mockRejectedValueOnce(httpError(503)).mockResolvedValue(clause({ id: ELSEWHERE, name: 'Force majeure' }))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await user.click(within(await screen.findByTestId('clause-detail-failed')).getByRole('button', { name: 'Retry' }))
    await detailHeading('Force majeure')
    expect(getClause).toHaveBeenCalledTimes(2)
    expect(urlOf(router)).toEqual({ clause: ELSEWHERE })
    expect(screen.queryByTestId('clause-detail-failed')).toBeNull()
  })

  it('shows the skeleton while Retry is on its way, and fails again as an error', async () => {
    let fail!: (reason: Error) => void
    vi.mocked(getClause).mockRejectedValueOnce(httpError(500)).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await user.click(within(await screen.findByTestId('clause-detail-failed')).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('clause-detail-loading')).toBeInTheDocument()
    fail(httpError(500))
    expect(await screen.findByTestId('clause-detail-failed')).toBeInTheDocument()
    expect(urlOf(router)).toEqual({ clause: ELSEWHERE })
  })

  it('a Retry that gets a 404 says the clause is gone and drops the param', async () => {
    vi.mocked(getClause).mockRejectedValueOnce(httpError(500)).mockRejectedValueOnce(httpError(404))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await user.click(within(await screen.findByTestId('clause-detail-failed')).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('This clause is no longer available.')).toBeInTheDocument()
    await waitFor(() => expect(urlOf(router)).toEqual({}))
  })

  it('leaves the failure behind when another clause is picked', async () => {
    vi.mocked(getClause).mockRejectedValue(httpError(500))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await screen.findByTestId('clause-detail-failed')
    await user.click(rowOf('Governing law'))
    await detailHeading('Governing law')
    expect(urlOf(router)).toEqual({ clause: GOVERNING })
    expect(screen.queryByTestId('clause-detail-failed')).toBeNull()
  })

  it('a 404 on a background refetch means gone; another failure there keeps the clause on screen', async () => {
    signInAs('admin')
    const user = userEvent.setup()
    vi.mocked(getClause).mockResolvedValue(clause({ id: ELSEWHERE, name: 'Force majeure' }))
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await detailHeading('Force majeure')
    vi.mocked(getClause).mockRejectedValue(httpError(500))
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(getClause).toHaveBeenCalledTimes(2))
    await detailHeading('Force majeure')
    expect(urlOf(router)).toEqual({ clause: ELSEWHERE })
    vi.mocked(getClause).mockRejectedValue(httpError(404))
    await user.click(await screen.findByRole('button', { name: 'Revoke approval' }))
    expect(await screen.findByText('This clause is no longer available.')).toBeInTheDocument()
    await waitFor(() => expect(urlOf(router)).toEqual({}))
  })

  it('shows a clause beyond the first 200 when the read finds it', async () => {
    vi.mocked(getClause).mockResolvedValue(clause({ id: ELSEWHERE, name: 'Force majeure' }))
    const router = await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await detailHeading('Force majeure')
    expect(getClause).toHaveBeenCalledTimes(1)
    expect(urlOf(router)).toEqual({ clause: ELSEWHERE })
    expect(rowNames()).not.toContain('Force majeure')
  })

  it('keeps showing a clause the filters hide', async () => {
    await renderClauses(`/clauses?status=draft&clause=${INDEMNITY}`)
    await detailHeading('Indemnification — mutual')
    expect(rowNames()).toEqual(['Limitation of liability', 'Confidentiality'])
    expect(getClause).not.toHaveBeenCalled()
  })

  it('Close clears `clause` and puts focus back on the row', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    expect(rowOf('Limitation of liability')).toHaveFocus()
  })
})
