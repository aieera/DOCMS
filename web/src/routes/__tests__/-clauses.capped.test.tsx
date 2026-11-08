// The Clauses page with a library bigger than one read: a jurisdiction or tag goes to the service,
// the counts follow what came back, and an empty list tells the truth about what was checked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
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
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn().mockResolvedValue(undefined) }))

import { listClauses, type Clause, type ListClausesParams } from '@/api/clauses'
import i18n from '@/i18n'
import arCommon from '../../../public/locales/ar/common.json'
import { bare, clause, renderClauses, rowNames, serve, signInAs } from './-clausesPage.fixtures'

const QUIET = { suppressErrorToast: true }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOTE = 'Filter lists, status and their counts cover up to 200 clauses, the most recently updated. Pick a jurisdiction or tag, or search for a whole word, to reach older ones.'

const firstPage = (): Clause[] =>
  Array.from({ length: 200 }, (_, i) => clause({ id: uuid(i), name: `Recent ${i}`, jurisdiction: 'US', tags: [] }))
const german = (n: number, approved = false) =>
  clause({ id: uuid(1000 + n), name: `German ${n}`, jurisdiction: 'DE', tags: ['venue'], approved_at: approved ? '2026-10-02T00:00:00Z' : null })

function serveCapped(answer: (params: ListClausesParams) => { clauses: Clause[]; total: number } | undefined) {
  serve(firstPage(), 250)
  vi.mocked(listClauses).mockImplementation((params = {}) =>
    Promise.resolve(answer(params) ?? { clauses: firstPage(), total: 250 }),
  )
}

const segment = (id: string) => screen.getByTestId(`clause-segment-${id}`)

beforeEach(() => {
  serve()
  signInAs('member')
})
afterEach(() => signInAs(undefined))

describe('Clauses page: filters in a capped library', () => {
  it('sends the link\'s jurisdiction to the service and shows what it holds, with counts that agree', async () => {
    const rows = [german(1, true), german(2), german(3)]
    serveCapped((p) => (p.jurisdiction === 'DE' ? { clauses: rows, total: 3 } : undefined))
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByText('German 1')
    expect(listClauses).toHaveBeenCalledWith({ jurisdiction: 'DE', limit: 200 }, QUIET)
    expect(rowNames()).toEqual(['German 1', 'German 2', 'German 3'])
    expect(screen.getByTestId('result-summary')).toHaveTextContent('3 clauses')
    expect(segment('all')).toHaveTextContent('3')
    expect(segment('approved')).toHaveTextContent('1')
    expect(segment('draft')).toHaveTextContent('2')
  })

  it('applies status on the client, over the service\'s rows', async () => {
    const rows = [german(1, true), german(2)]
    serveCapped((p) => (p.jurisdiction === 'DE' ? { clauses: rows, total: 2 } : undefined))
    const user = userEvent.setup()
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByText('German 1')
    await user.click(segment('approved'))
    await waitFor(() => expect(rowNames()).toEqual(['German 1']))
    for (const [params] of vi.mocked(listClauses).mock.calls) expect(params).not.toHaveProperty('status')
  })

  it('keeps the nav over the loaded rows, and the note says so', async () => {
    const rows = [german(1), firstPage()[0]]
    serveCapped((p) => (p.jurisdiction === 'US' ? { clauses: rows, total: 2 } : undefined))
    await renderClauses('/clauses?jurisdiction=US')
    expect(await screen.findByRole('note')).toHaveTextContent(NOTE)
    expect(within(screen.getByTestId('clause-nav-jurisdiction-US')).getByText('200')).toBeInTheDocument()
  })

  it('leaves "No jurisdiction" on the client and sends nothing for it', async () => {
    serveCapped(() => undefined)
    await renderClauses('/clauses?jurisdiction=__none__')
    await screen.findByRole('note')
    expect(vi.mocked(listClauses).mock.calls.map(([params]) => params)).toEqual([{ limit: 200 }])
  })
})

describe('Clauses page: a read that holds more than it sent', () => {
  const summary = () => screen.getByTestId('result-summary')
  const twoHundred = () => Array.from({ length: 200 }, (_, i) => german(i + 1, i % 2 === 1))
  const big = (p: ListClausesParams) => (p.jurisdiction === 'DE' ? { clauses: twoHundred(), total: 250 } : undefined)

  it('says how many the filter holds and how many are listed; the segments stay with the listed rows', async () => {
    serveCapped(big)
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByText('German 1')
    expect(bare(summary().textContent ?? '')).toContain('200 of 250 clauses')
    expect(segment('all')).toHaveTextContent('200')
    expect(segment('approved')).toHaveTextContent('100')
    expect(segment('draft')).toHaveTextContent('100')
    expect(screen.getByRole('note')).toHaveTextContent(NOTE)
  })

  it('with a status pressed it counts within the listed rows and leaves the 250 out', async () => {
    serveCapped(big)
    const user = userEvent.setup()
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByText('German 1')
    await user.click(segment('approved'))
    await waitFor(() => expect(bare(summary().textContent ?? '')).toContain('100 of the 200 listed'))
    expect(summary()).not.toHaveTextContent('250')
  })

  it('reads the same for "0": nothing approved among the rows listed', async () => {
    const drafts = Array.from({ length: 200 }, (_, i) => german(i + 1))
    serveCapped((p) => (p.jurisdiction === 'DE' ? { clauses: drafts, total: 250 } : undefined))
    await renderClauses('/clauses?jurisdiction=DE&status=approved')
    await screen.findByRole('heading', { name: 'No match in the clauses checked' })
    expect(bare(summary().textContent ?? '')).toContain('0 of the 200 listed')
  })

  it('tells the bare capped library the same way', async () => {
    serveCapped(() => undefined)
    await renderClauses()
    await screen.findByText('Recent 0')
    expect(bare(summary().textContent ?? '')).toContain('200 of 250 clauses')
  })

  it('stays a plain count when the service sent all the filter holds', async () => {
    serveCapped((p) => (p.jurisdiction === 'DE' ? { clauses: [german(1)], total: 1 } : undefined))
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByText('German 1')
    expect(bare(summary().textContent ?? '')).toContain('1 clause')
    expect(summary()).not.toHaveTextContent(/ of /)
  })

  it('says "Searching…", not a figure, until the filter has answered', async () => {
    serve(firstPage(), 250)
    vi.mocked(listClauses).mockImplementation((params = {}) =>
      params.jurisdiction ? new Promise(() => {}) : Promise.resolve({ clauses: firstPage(), total: 250 }),
    )
    await renderClauses('/clauses?jurisdiction=DE')
    await screen.findByRole('note')
    expect(summary()).toHaveTextContent('Searching…')
    expect(summary()).not.toHaveTextContent('250')
  })
})

describe('Clauses: the Arabic for "200 of 250 clauses"', () => {
  beforeEach(() => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    return i18n.changeLanguage('ar')
  })
  afterEach(() => i18n.changeLanguage('en'))

  it.each([
    [250, '200 من أصل 250 بندًا'],
    [203, '200 من أصل 203 بنود'],
    [201, '200 من أصل 201 بند'],
    [300, '200 من أصل 300 بند'],
  ])('agrees the noun with the total (%i)', (count, text) => {
    expect(bare(i18n.t('clauses.result_of_total', { ns: 'common', count, shown: '200' }))).toBe(text)
  })
})

describe('Clauses page: an empty list in a capped library', () => {
  const heading = (name: string) => screen.findByRole('heading', { name })

  it('says what was checked when only the loaded rows could be', async () => {
    serveCapped(() => undefined)
    await renderClauses('/clauses?status=approved')
    await heading('No match in the clauses checked')
    expect(screen.queryByRole('heading', { name: 'No clauses match' })).toBeNull()
  })

  it('says it plainly when the service answered the filter in full', async () => {
    serveCapped((p) => (p.jurisdiction === 'XX' ? { clauses: [], total: 0 } : undefined))
    await renderClauses('/clauses?jurisdiction=XX')
    await heading('No clauses match')
  })

  it('stays careful when the filter itself is capped: older rows may match the status', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => clause({ id: uuid(2000 + i), name: `US ${i}`, jurisdiction: 'US' }))
    serveCapped((p) => (p.jurisdiction === 'US' ? { clauses: rows, total: 240 } : undefined))
    await renderClauses('/clauses?jurisdiction=US&status=approved')
    await heading('No match in the clauses checked')
  })

  it('tells the library apart: an empty library is never capped', async () => {
    serve([], 0)
    await renderClauses()
    await heading('No clauses yet')
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByRole('note')).toBeNull()
  })
})
