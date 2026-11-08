// Things that happen to the Clauses page while a change is on its way: the reader leaves, picks
// another row, or finds the clause has gone in another tab. And each clause gets a fresh pane.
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

import {
  approveClause, createClause, deleteClause, getClauseVariations, listClauses, patchClause, revokeClauseApproval, type Clause,
} from '@/api/clauses'
import { notify } from '@/lib/notify'
import {
  clause, detailHeading, GOVERNING, httpError, LIABILITY, library, renderClauses, rowNames, rowOf, serve, signInAs, urlOf,
} from './-clausesPage.fixtures'

const NEW_ID = '77777777-7777-4777-8777-777777777777'
const detail = () => within(screen.getByTestId('clause-detail'))

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => {
  serve()
  signInAs('admin')
  vi.mocked(approveClause).mockReset().mockResolvedValue(undefined)
  vi.mocked(revokeClauseApproval).mockReset().mockResolvedValue(undefined)
  vi.mocked(deleteClause).mockReset().mockResolvedValue(undefined)
  vi.mocked(patchClause).mockReset()
  vi.mocked(createClause).mockReset().mockResolvedValue({ id: NEW_ID })
  vi.mocked(notify.success).mockClear()
  vi.mocked(notify.error).mockClear()
})
afterEach(() => signInAs(undefined))

async function createThroughDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getAllByRole('button', { name: 'New clause' })[0])
  const dialog = within(await screen.findByRole('dialog'))
  await user.type(dialog.getByLabelText('Name'), 'Brand new')
  await user.type(dialog.getByLabelText('Body'), 'New wording.')
  await user.click(dialog.getByRole('button', { name: 'Create clause' }))
}

describe('Clauses page: a finished change does not pull the reader back', () => {
  it('Create: leaving during the refetch stays left', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    const list = deferred<{ clauses: Clause[]; total: number }>()
    vi.mocked(listClauses).mockReturnValue(list.promise)
    await createThroughDialog(user)
    await waitFor(() => expect(notify.success).toHaveBeenCalled())

    await act(async () => { void router.navigate({ to: '/' }) })
    await screen.findByText('dashboard')
    list.resolve({ clauses: [clause({ id: NEW_ID, name: 'Brand new' }), ...library()], total: 5 })
    await settle()
    expect(router.state.location.pathname).toBe('/')
  })

  it('Create: picking another row during the refetch keeps that row', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    const list = deferred<{ clauses: Clause[]; total: number }>()
    vi.mocked(listClauses).mockReturnValue(list.promise)
    await createThroughDialog(user)
    await waitFor(() => expect(notify.success).toHaveBeenCalled())

    await user.click(rowOf('Governing law'))
    await waitFor(() => expect(urlOf(router).clause).toBe(GOVERNING))
    list.resolve({ clauses: [clause({ id: NEW_ID, name: 'Brand new' }), ...library()], total: 5 })
    await settle()
    expect(urlOf(router).clause).toBe(GOVERNING)
  })

  it('Create: staying still selects the new clause', async () => {
    const user = userEvent.setup()
    const router = await renderClauses()
    await screen.findByText('Governing law')
    vi.mocked(listClauses).mockResolvedValue({ clauses: [clause({ id: NEW_ID, name: 'Brand new' }), ...library()], total: 5 })
    await createThroughDialog(user)
    await waitFor(() => expect(urlOf(router).clause).toBe(NEW_ID))
  })

  it('Delete: leaving while the call runs stays left, and the outcome is still reported', async () => {
    const user = userEvent.setup()
    const call = deferred<void>()
    vi.mocked(deleteClause).mockReturnValue(call.promise)
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(screen.getByTestId('clause-more-menu'))
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete clause' }))

    await act(async () => { void router.navigate({ to: '/' }) })
    await screen.findByText('dashboard')
    call.resolve()
    await settle()
    expect(router.state.location.pathname).toBe('/')
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Clause deleted'))
  })
})

describe('Clauses page: a change to a clause that has gone (404)', () => {
  const withoutLiability = () => library().filter((c) => c.id !== LIABILITY)
  const goneElsewhere = () => vi.mocked(listClauses).mockResolvedValue({ clauses: withoutLiability(), total: 3 })

  it('Approve reloads: the row and the detail go and the page says it has gone', async () => {
    vi.mocked(approveClause).mockRejectedValue(httpError(404))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    goneElsewhere()
    await user.click(detail().getByRole('button', { name: 'Approve' }))
    await screen.findByText('This clause is no longer available.')
    expect(rowNames()).not.toContain('Limitation of liability')
    expect(urlOf(router).clause).toBeUndefined()
    expect(notify.error).toHaveBeenCalledTimes(1)
  })

  it('Revoke reloads the same way', async () => {
    vi.mocked(revokeClauseApproval).mockRejectedValue(httpError(404))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${GOVERNING}`)
    await detailHeading('Governing law')
    vi.mocked(listClauses).mockResolvedValue({ clauses: library().filter((c) => c.id !== GOVERNING), total: 3 })
    await user.click(detail().getByRole('button', { name: 'Revoke approval' }))
    await screen.findByText('This clause is no longer available.')
  })

  it('Delete closes its dialog: there is nothing left to retry', async () => {
    vi.mocked(deleteClause).mockRejectedValue(httpError(404))
    const user = userEvent.setup()
    const router = await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    goneElsewhere()
    await user.click(screen.getByTestId('clause-more-menu'))
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete clause' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(rowNames()).not.toContain('Limitation of liability')
    expect(urlOf(router).clause).toBeUndefined()
    expect(notify.error).toHaveBeenCalledTimes(1)
  })

  it('Edit closes its dialog and reloads', async () => {
    vi.mocked(patchClause).mockRejectedValue(httpError(404))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    goneElsewhere()
    await user.click(detail().getByRole('button', { name: 'Edit' }))
    const dialog = within(await screen.findByRole('dialog'))
    await user.type(dialog.getByLabelText('Name'), ' two')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await screen.findByText('This clause is no longer available.')
  })

  it('leaves the dialog open on any other failure: trying again can help', async () => {
    vi.mocked(deleteClause).mockRejectedValue(httpError(500))
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(screen.getByTestId('clause-more-menu'))
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Delete clause' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(rowNames()).toContain('Limitation of liability')
  })
})

describe('Clauses page: each clause opens fresh', () => {
  it('starts Copy over when another clause is chosen while "Copied" shows', async () => {
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(detail().getByRole('button', { name: 'Copy' }))
    expect(await detail().findByText('Copied')).toBeInTheDocument()
    await user.click(rowOf('Governing law'))
    await detailHeading('Governing law')
    expect(detail().queryByText('Copied')).toBeNull()
    expect(detail().getByRole('button', { name: 'Copy' })).toBeInTheDocument()
  })

  it('folds "Show N more" again when another clause is chosen', async () => {
    const documents = Array.from({ length: 7 }, (_, i) => ({ id: `d-${i}`, title: `Contract ${i + 1}`, workspace_id: 'w-1' }))
    vi.mocked(getClauseVariations).mockResolvedValue({ variations: [], total_documents: 7, documents })
    const user = userEvent.setup()
    await renderClauses(`/clauses?clause=${LIABILITY}`)
    await detailHeading('Limitation of liability')
    await user.click(await detail().findByRole('button', { name: 'Show 2 more' }))
    await detail().findByRole('link', { name: 'Contract 7' })
    await user.click(rowOf('Governing law'))
    await detailHeading('Governing law')
    expect(await detail().findByRole('button', { name: 'Show 2 more' })).toBeInTheDocument()
  })
})
