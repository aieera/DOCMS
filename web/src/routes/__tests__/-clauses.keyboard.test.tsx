// The Clauses page by keyboard: the list is one Tab stop, Esc in the detail goes back to the row, a
// phone-width selection moves to the detail, and Clear filters ends on the search field.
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

import { detailHeading, GOVERNING, LIABILITY, renderClauses, rowNames, rowOf, serve, signInAs, urlOf } from './-clausesPage.fixtures'

const NARROW = '(max-width: 900px)'
const searchBox = () => screen.getByRole('searchbox', { name: 'Search clauses' })

const realMatchMedia = window.matchMedia

function matchNarrow() {
  window.matchMedia = ((query: string) => ({
    matches: query === NARROW,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  serve()
  signInAs('member')
})
afterEach(() => {
  window.matchMedia = realMatchMedia
  signInAs(undefined)
})

describe('Clauses page: the list by keyboard', () => {
  it('Tab reaches one stop in the list, then leaves it', async () => {
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Governing law')
    screen.getByRole('combobox', { name: 'Tag' }).focus()
    await user.tab()
    expect(rowOf('Indemnification — mutual')).toHaveFocus()
    await user.tab()
    expect(document.activeElement?.hasAttribute('data-clause-id')).toBe(false)
  })

  it('ArrowDown moves focus without selecting; Enter writes `clause`', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    rowOf('Indemnification — mutual').focus()
    await user.keyboard('{ArrowDown}')
    expect(rowOf('Limitation of liability')).toHaveFocus()
    expect(urlOf(router)).toEqual({})
    await user.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(urlOf(router)).toEqual({ clause: GOVERNING }))
    await detailHeading('Governing law')
  })

  it('Tab lands on the selected row', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    screen.getByRole('combobox', { name: 'Tag' }).focus()
    await user.tab()
    expect(rowOf('Limitation of liability')).toHaveFocus()
  })

  it('Esc inside the detail focuses the selected row', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    within(screen.getByTestId('clause-detail')).getByRole('button', { name: 'Edit' }).focus()
    await user.keyboard('{Escape}')
    expect(rowOf('Limitation of liability')).toHaveFocus()
  })

  it('Esc goes to the list when the filters hide the selected row', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?status=approved&clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    within(screen.getByTestId('clause-detail')).getByRole('button', { name: 'Edit' }).focus()
    await user.keyboard('{Escape}')
    expect(rowOf('Indemnification — mutual')).toHaveFocus()
  })
})

describe('Clauses page: selecting at phone width', () => {
  it('moves focus to the detail heading, and scrolls it into view', async () => {
    matchNarrow()
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Governing law')
    await user.click(rowOf('Governing law'))
    const heading = await detailHeading('Governing law')
    await waitFor(() => expect(heading).toHaveFocus())
    expect(scrolled).toHaveBeenCalled()
    scrolled.mockRestore()
  })

  it('does the same on the row that is already selected', async () => {
    matchNarrow()
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${GOVERNING}`)
    const heading = await detailHeading('Governing law')
    await user.click(rowOf('Governing law'))
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('leaves focus on the row on a wide screen', async () => {
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Governing law')
    await user.click(rowOf('Governing law'))
    await detailHeading('Governing law')
    expect(rowOf('Governing law')).toHaveFocus()
  })
})

describe('Clauses page: Clear filters', () => {
  it('in the summary resets the text and every filter, keeps the selection, and focuses the search field', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?jurisdiction=US-CA&tag=liability&status=draft&clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.type(searchBox(), 'capped')
    await user.click(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(urlOf(router)).toEqual({ clause: LIABILITY }))
    expect(searchBox()).toHaveValue('')
    expect(searchBox()).toHaveFocus()
    expect(rowNames()).toHaveLength(4)
  })

  it('in the no-match state does the same, once its own button is gone', async () => {
    const user = userEvent.setup()
    const router = await renderClauses('/clauses?jurisdiction=EU')
    await screen.findByText('Governing law')
    await user.type(searchBox(), 'nothing like this')
    const empty = screen.getByTestId('clause-list-empty')
    expect(within(empty).getByRole('heading', { name: 'No clauses match' })).toBeInTheDocument()
    await user.click(within(empty).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    expect(searchBox()).toHaveValue('')
    expect(searchBox()).toHaveFocus()
    expect(screen.queryByTestId('clause-list-empty')).toBeNull()
  })
})
