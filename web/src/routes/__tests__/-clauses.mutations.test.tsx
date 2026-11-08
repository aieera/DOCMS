// The Clauses page's changes: Approve and Revoke flip at once from the cache, Delete asks first, Edit
// and Create end on what the service now holds. One failure, one toast (PF-17).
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

import {
  approveClause, createClause, deleteClause, getClause, getClauseVariations, listClauses, patchClause, revokeClauseApproval,
} from '@/api/clauses'
import { notify } from '@/lib/notify'
import {
  bare, clause, detailHeading, ELSEWHERE, GOVERNING, httpError, INDEMNITY, LIABILITY, library, renderClauses, rowNames,
  rowOf, serve, signInAs, urlOf,
} from './-clausesPage.fixtures'

const QUIET = { suppressErrorToast: true }
const detail = () => within(screen.getByTestId('clause-detail'))
const rowBadge = (name: string) => within(rowOf(name).closest('li') as HTMLElement)

beforeEach(() => {
  serve()
  signInAs('admin')
  vi.mocked(approveClause).mockReset().mockResolvedValue(undefined)
  vi.mocked(revokeClauseApproval).mockReset().mockResolvedValue(undefined)
  vi.mocked(deleteClause).mockReset().mockResolvedValue(undefined)
  vi.mocked(patchClause).mockReset()
  vi.mocked(createClause).mockReset()
  vi.mocked(notify.success).mockClear()
  vi.mocked(notify.error).mockClear()
})
afterEach(() => signInAs(undefined))

describe('Clauses page: approval', () => {
  it('an admin approves a draft: badge and button flip at once from the cache, and it toasts', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    vi.mocked(listClauses).mockReturnValue(new Promise(() => {})) // the refetch never lands
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    expect(approveClause).toHaveBeenCalledWith(LIABILITY, QUIET)
    expect(await detail().findByRole('button', { name: 'Revoke approval' })).toBeInTheDocument()
    expect(rowBadge('Limitation of liability').getByText('Approved')).toBeInTheDocument()
    expect(notify.success).toHaveBeenCalledWith('Clause approved')
  })

  it('an owner revokes: it mirrors Approve', async () => {
    signInAs('owner')
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${INDEMNITY}`)
    await detailHeading('Indemnification — mutual')
    vi.mocked(listClauses).mockReturnValue(new Promise(() => {}))
    await user.click(detail().getByRole('button', { name: 'Revoke approval' }))
    expect(revokeClauseApproval).toHaveBeenCalledWith(INDEMNITY, QUIET)
    expect(await detail().findByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(rowBadge('Indemnification — mutual').getByText('Draft')).toBeInTheDocument()
    expect(notify.success).toHaveBeenCalledWith('Approval revoked')
  })

  it('a member sees neither Approve nor Revoke', async () => {
    signInAs('member')
    await renderClauses(`/clauses?clause=${INDEMNITY}`)
    await detailHeading('Indemnification — mutual')
    expect(detail().queryByRole('button', { name: 'Revoke approval' })).toBeNull()
    expect(detail().queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(detail().getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  })

  it('waits while a change is on its way: the footer is busy and its buttons hold', async () => {
    vi.mocked(approveClause).mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByTestId('clause-detail-footer')).toHaveAttribute('aria-busy', 'true'))
    expect(detail().getByRole('button', { name: 'Approve' })).toHaveAttribute('aria-disabled', 'true')
    expect(detail().getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    await user.click(detail().getByRole('button', { name: 'Edit' }))
    expect(approveClause).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports a failed approval once, with the state unchanged', async () => {
    vi.mocked(approveClause).mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith('Approve failed')
    expect(detail().getByRole('button', { name: 'Approve' })).toBeEnabled()
    expect(rowBadge('Limitation of liability').getByText('Draft')).toBeInTheDocument()
  })

  it('patches a clause beyond the first 200 too', async () => {
    vi.mocked(getClause).mockResolvedValue(clause({ id: ELSEWHERE, name: 'Force majeure' }))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${ELSEWHERE}`)
    await detailHeading('Force majeure')
    vi.mocked(getClause).mockReturnValue(new Promise(() => {}))
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    expect(await detail().findByRole('button', { name: 'Revoke approval' })).toBeInTheDocument()
  })
})

describe('Clauses page: delete', () => {
  async function askToDelete(user: ReturnType<typeof userEvent.setup>) {
    await user.click(detail().getByRole('button', { name: /^More actions for/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    return screen.findByRole('alertdialog', { name: (n) => bare(n) === 'Delete “Limitation of liability”?' })
  }

  it('opens the confirmation with focus on Cancel; Cancel calls nothing and hands focus back', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    const dialog = await askToDelete(user)
    expect(dialog).toHaveTextContent('It leaves the library and is no longer matched in new documents. Documents are not changed.')
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancel).toHaveFocus())
    await user.click(cancel)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteClause).not.toHaveBeenCalled()
    expect(urlOf(router)).toEqual({ clause: LIABILITY })
    await waitFor(() => expect(detail().getByRole('button', { name: /^More actions for/ })).toHaveFocus())
  })

  it('Confirm calls deleteClause, clears `clause`, toasts and focuses the list', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    const dialog = await askToDelete(user)
    vi.mocked(listClauses).mockResolvedValue({ clauses: library().filter((c) => c.id !== LIABILITY), total: 3 })
    await user.click(within(dialog).getByRole('button', { name: 'Delete clause' }))
    await waitFor(() => expect(urlOf(router)).toEqual({}))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteClause).toHaveBeenCalledWith(LIABILITY, QUIET)
    expect(notify.success).toHaveBeenCalledWith('Clause deleted')
    await waitFor(() => expect(rowOf('Indemnification — mutual')).toHaveFocus())
    expect(rowNames()).not.toContain('Limitation of liability')
    expect(getClause).not.toHaveBeenCalled()
    expect(screen.queryByText('This clause is no longer available.')).toBeNull()
  })

  it('focuses the search field when the last clause goes', async () => {
    serve([library()[1]])
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    const dialog = await askToDelete(user)
    vi.mocked(listClauses).mockResolvedValue({ clauses: [], total: 0 })
    await user.click(within(dialog).getByRole('button', { name: 'Delete clause' }))
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search clauses' })).toHaveFocus())
  })

  it('keeps the dialog on a failure and reports it once', async () => {
    vi.mocked(deleteClause).mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    const dialog = await askToDelete(user)
    await user.click(within(dialog).getByRole('button', { name: 'Delete clause' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Delete failed'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(urlOf(router)).toEqual({ clause: LIABILITY })
  })
})

describe('Clauses page: edit and create', () => {
  it('saving a new wording shows Draft after the refetch and reads the usage again', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${INDEMNITY}`)
    await detailHeading('Indemnification — mutual')
    await waitFor(() => expect(getClauseVariations).toHaveBeenCalled())
    const usageReads = vi.mocked(getClauseVariations).mock.calls.length
    const edited = clause({ id: INDEMNITY, jurisdiction: 'US-CA', tags: ['indemnification', '2024'], body_text: 'New wording.', version: 3 })
    vi.mocked(patchClause).mockResolvedValue(edited)
    vi.mocked(listClauses).mockResolvedValue({ clauses: [edited, ...library().slice(1)], total: 4 })
    await user.click(detail().getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    const body = within(dialog).getByRole('textbox', { name: 'Body' })
    await user.clear(body)
    await user.type(body, 'New wording.')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(rowBadge('Indemnification — mutual').getByText('Draft')).toBeInTheDocument())
    expect(detail().getByText('New wording.')).toBeInTheDocument()
    await waitFor(() => expect(vi.mocked(getClauseVariations).mock.calls.length).toBeGreaterThan(usageReads))
  })

  it('leaves the usage alone when the wording did not change', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await waitFor(() => expect(getClauseVariations).toHaveBeenCalled())
    const usageReads = vi.mocked(getClauseVariations).mock.calls.length
    const renamed = { ...library()[1], name: 'Liability cap', version: 2 }
    vi.mocked(patchClause).mockResolvedValue(renamed)
    vi.mocked(listClauses).mockResolvedValue({ clauses: [library()[0], renamed, ...library().slice(2)], total: 4 })
    await user.click(detail().getByRole('button', { name: 'Edit' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.type(name, 'Liability cap')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await detailHeading('Liability cap')
    expect(vi.mocked(getClauseVariations).mock.calls.length).toBe(usageReads)
  })

  const created = clause({ id: ELSEWHERE, name: 'Force majeure', jurisdiction: 'EU' })

  async function createOne(user: ReturnType<typeof userEvent.setup>, refetch: 'lands' | 'fails' = 'lands') {
    vi.mocked(createClause).mockResolvedValue({ id: ELSEWHERE })
    if (refetch === 'lands') vi.mocked(listClauses).mockResolvedValue({ clauses: [created, ...library()], total: 5 })
    else vi.mocked(listClauses).mockRejectedValue(httpError(500))
    await user.click(screen.getAllByRole('button', { name: 'New clause' })[0])
    const dialog = await screen.findByRole('dialog', { name: 'New clause' })
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'Force majeure')
    await user.type(within(dialog).getByRole('textbox', { name: 'Body' }), 'Acts of god.')
    await user.click(within(dialog).getByRole('button', { name: 'Create clause' }))
  }

  it('Create closes the dialog, writes the new id and focuses its row once the refetched list has it', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    await createOne(user)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(urlOf(router)).toEqual({ clause: ELSEWHERE }))
    await detailHeading('Force majeure')
    await waitFor(() => expect(rowOf('Force majeure')).toHaveFocus())
    expect(getClause).not.toHaveBeenCalled()
  })

  it('puts focus on the heading of a new clause the filters hide, and does not take it later when a filter lifts', async () => {
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${GOVERNING}&status=approved`)
    await detailHeading('Governing law')
    await createOne(user)
    await waitFor(() => expect(urlOf(router)).toEqual({ clause: ELSEWHERE, status: 'approved' }))
    const heading = await detailHeading('Force majeure')
    await waitFor(() => expect(heading).toHaveFocus())
    expect(rowNames()).not.toContain('Force majeure')
    await user.click(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' }))
    await waitFor(() => expect(rowNames()).toContain('Force majeure'))
    expect(screen.getByRole('searchbox', { name: 'Search clauses' })).toHaveFocus()
  })

  it('puts focus on the heading when the refetch fails, once the clause is read on its own', async () => {
    vi.mocked(getClause).mockResolvedValue(created)
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Governing law')
    await createOne(user, 'fails')
    const heading = await detailHeading('Force majeure')
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('leaves focus on New clause when neither read can show the clause, never on the body', async () => {
    vi.mocked(getClause).mockRejectedValue(httpError(500))
    const user = userEvent.setup()
    await renderClauses()
    await screen.findByText('Governing law')
    await createOne(user, 'fails')
    await screen.findByTestId('clause-detail-failed')
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'New clause' })[0]).toHaveFocus())
  })
})
