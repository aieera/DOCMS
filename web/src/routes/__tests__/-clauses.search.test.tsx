// The Clauses page's search over a library bigger than one read (`useClauseLibrary`): the note, the
// server's rows taken as they are, a provisional list and a search that fails.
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

import { listClauses, type Clause } from '@/api/clauses'
import { clause, LIABILITY, renderClauses, rowNames, serve, signInAs, urlOf } from './-clausesPage.fixtures'

const QUIET = { suppressErrorToast: true }
const CAPPED_NOTE = 'Filter lists, status and their counts cover up to 200 clauses, the most recently updated. Pick a jurisdiction or tag, or search for a whole word, to reach older ones.'
// The server's full-text search stems; no loaded row and not the server's own row holds this text.
const STEMMED = 'indemnity'
const searchBox = () => screen.getByRole('searchbox', { name: 'Search clauses' })

/** 200 rows, numbered, half of them approved. */
const firstPage = (): Clause[] =>
  Array.from({ length: 200 }, (_, i) =>
    clause({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      name: `Clause ${i}`,
      jurisdiction: i % 2 ? 'EU' : 'US-CA',
      approved_at: i % 2 ? '2026-10-02T00:00:00Z' : null,
    }),
  )

/** A library of 250 whose reads answer `search` for any `q`. */
function serveCapped(search: () => Promise<{ clauses: Clause[]; total: number }>) {
  serve(firstPage(), 250)
  vi.mocked(listClauses).mockImplementation((params = {}) =>
    params.q ? search() : Promise.resolve({ clauses: firstPage(), total: 250 }),
  )
}

const FOUND = clause({ id: LIABILITY, name: 'Hold harmless', body_text: 'Nothing in common with the query.', jurisdiction: 'EU' })

beforeEach(() => {
  serve()
  signInAs('member')
})
afterEach(() => signInAs(undefined))

describe('Clauses page: a capped library', () => {
  it('shows the capped note, and a search asks the server with q', async () => {
    serveCapped(() => Promise.resolve({ clauses: [FOUND], total: 1 }))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    expect(screen.getByText(CAPPED_NOTE)).toBeInTheDocument()
    await user.type(searchBox(), 'indemn')
    await waitFor(() => expect(listClauses).toHaveBeenCalledWith({ q: 'indemn', limit: 200 }, QUIET))
  })

  it('shows no note when the library fits', async () => {
    await renderClauses()
    await screen.findByText('Governing law')
    expect(screen.queryByText(CAPPED_NOTE)).toBeNull()
  })

  it('never filters the server\'s rows by q itself, and still filters them by status and jurisdiction', async () => {
    serveCapped(() => Promise.resolve({ clauses: [FOUND], total: 1 }))
    const user = userEvent.setup()
    await renderClauses('/clauses?jurisdiction=EU')
    await screen.findByText('Clause 1')
    await user.type(searchBox(), STEMMED)
    await waitFor(() => expect(rowNames()).toEqual(['Hold harmless']))
    expect(screen.getByTestId('result-summary')).toHaveTextContent('1 clause')
  })

  it('keeps the nav and segment counts over the loaded library while a search narrows the list', async () => {
    serveCapped(() => Promise.resolve({ clauses: [FOUND], total: 1 }))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    await user.type(searchBox(), STEMMED)
    await waitFor(() => expect(rowNames()).toEqual(['Hold harmless']))
    const status = screen.getByTestId('clause-status')
    expect(within(status).getByRole('button', { name: /^All/ })).toHaveAccessibleName('All, 200')
    expect(screen.getByTestId('clause-nav-jurisdiction-EU')).toHaveTextContent('100')
  })

  it('dims the list and holds the count back while the search is on its way', async () => {
    let answer!: (value: { clauses: Clause[]; total: number }) => void
    serveCapped(() => new Promise((resolve) => { answer = resolve }))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    await user.type(searchBox(), 'Clause 1')
    await waitFor(() => expect(listClauses).toHaveBeenCalledWith({ q: 'Clause 1', limit: 200 }, QUIET))
    const scroller = screen.getByTestId('clause-list-scroll')
    expect(scroller).toHaveAttribute('aria-busy', 'true')
    expect(scroller.className).toContain('opacity-60')
    expect(screen.getByTestId('result-summary')).toHaveTextContent('Searching…')
    expect(screen.getByTestId('result-summary')).not.toHaveTextContent(/\d+ clauses?/)
    answer({ clauses: [FOUND], total: 1 })
    await waitFor(() => expect(scroller).not.toHaveAttribute('aria-busy'))
    expect(screen.getByTestId('result-summary')).toHaveTextContent(/\d+ clauses/)
  })

  it('shows skeletons, never "No clauses match", while an empty list is still provisional', async () => {
    serveCapped(() => new Promise(() => {}))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    await user.type(searchBox(), 'zzz')
    expect(screen.queryByText('No clauses match')).toBeNull()
    expect(screen.getAllByTestId('clause-row-skeleton').length).toBeGreaterThan(0)
  })

  it('keeps the local matches and says so when the search fails, and Retry asks again', async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ clauses: [FOUND], total: 1 })
    serveCapped(search)
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    await user.type(searchBox(), 'Clause 12')
    const note = await screen.findByTestId('clause-list-stale')
    expect(note).toHaveTextContent("Couldn't search the whole library. Showing matches from the loaded clauses.")
    expect(note).not.toHaveTextContent("Couldn't load the clause library")
    expect(rowNames()).toContain('Clause 12')
    expect(screen.queryByTestId('clause-list-error')).toBeNull()
    await user.click(within(note).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(rowNames()).toContain('Hold harmless'))
    expect(screen.queryByTestId('clause-list-stale')).toBeNull()
  })

  it('shows the error with Retry when the failed search leaves nothing to show', async () => {
    serveCapped(() => Promise.reject(new Error('boom')))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Clause 0')
    await user.type(searchBox(), 'zzz')
    expect(await screen.findByTestId('clause-list-error')).toBeInTheDocument()
    expect(screen.queryByTestId('clause-list-stale')).toBeNull()
  })

  it('leaves the URL alone: q is page state', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    await user.type(searchBox(), 'law')
    expect(urlOf(router)).toEqual({})
  })
})
