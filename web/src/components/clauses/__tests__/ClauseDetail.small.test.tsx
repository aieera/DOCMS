// The detail's smaller promises: busy buttons that keep focus, a menu copy that says so, tag chips
// that survive repeats, figures through the formatters.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from '@/test/renderWithProviders'
import { getClauseVariations } from '@/api/clauses'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { ClauseDetail } from '../ClauseDetail'
import { makeClause, makeVariations, plain } from './clauseDetail.fixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { MockLink } = await import('./MockLink')
  return { ...(await importOriginal<typeof import('@tanstack/react-router')>()), Link: MockLink }
})
vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  getClauseVariations: vi.fn(),
}))
vi.mock('@/lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  vi.mocked(getClauseVariations).mockReset().mockResolvedValue(makeVariations(2))
  vi.mocked(copyText).mockReset().mockResolvedValue(undefined)
  vi.mocked(notify.success).mockClear()
  vi.mocked(notify.error).mockClear()
})

function renderDetail(over: Partial<React.ComponentProps<typeof ClauseDetail>> = {}) {
  const fns = { onEdit: vi.fn(), onApprove: vi.fn(), onRevoke: vi.fn(), onDelete: vi.fn(), onClose: vi.fn(), onEscape: vi.fn() }
  return { ...fns, ...renderWithProviders(<ClauseDetail clause={makeClause()} canManage {...fns} {...over} />) }
}

const moreMenu = () => screen.getByRole('button', { name: (n) => plain(n).startsWith('More actions for') })

describe('ClauseDetail: while a change is on its way', () => {
  it('keeps the pressed button focusable and ignores a further press', async () => {
    const user = userEvent.setup()
    const { onApprove, onEdit } = renderDetail({ busy: true })
    const approve = screen.getByRole('button', { name: 'Approve' })
    approve.focus()
    await user.keyboard('{Enter}')
    expect(approve).toHaveFocus()
    expect(approve).toBeEnabled()
    expect(onApprove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('Revoke holds the same way', async () => {
    const user = userEvent.setup()
    const { onRevoke } = renderDetail({ busy: true, clause: makeClause({ approved_at: '2026-10-02T00:00:00Z' }) })
    await user.click(screen.getByRole('button', { name: 'Revoke approval' }))
    expect(onRevoke).not.toHaveBeenCalled()
  })

  it('answers a press when nothing is on its way', async () => {
    const user = userEvent.setup()
    const { onApprove } = renderDetail()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onApprove).toHaveBeenCalledTimes(1)
  })
})

describe('ClauseDetail: Copy', () => {
  it('toasts a copy from the menu: "Copied" in the wording header may be out of view', async () => {
    const user = userEvent.setup()
    renderDetail()
    await user.click(moreMenu())
    await user.click(screen.getByRole('menuitem', { name: 'Copy wording' }))
    await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
    expect(notify.success).toHaveBeenCalledWith('Copied')
  })

  it('does not toast the header button, which says "Copied" where it was pressed', async () => {
    const user = userEvent.setup()
    renderDetail()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('reports a refused copy from the menu once, and does not toast success', async () => {
    vi.mocked(copyText).mockRejectedValue(new Error('denied'))
    const user = userEvent.setup()
    renderDetail()
    await user.click(moreMenu())
    await user.click(screen.getByRole('menuitem', { name: 'Copy wording' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.success).not.toHaveBeenCalled()
  })
})

describe('ClauseDetail: what it reads from the clause', () => {
  it('formats the version as the list does', () => {
    renderDetail({ clause: makeClause({ version: 1234 }) })
    expect(screen.getByText((_c, el) => el?.tagName === 'P' && plain(el.textContent).startsWith('v1,234 · Updated'))).toBeInTheDocument()
  })

  it('reads a null tag list as none, as the filters do', () => {
    renderDetail({ clause: makeClause({ tags: null as unknown as string[] }) })
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
  })

  it('shows a repeated stored tag once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderDetail({ clause: makeClause({ tags: ['nda', 'nda', 'nda '] }) })
    expect(screen.getAllByText('nda')).toHaveLength(1)
    expect(error.mock.calls.filter(([m]) => String(m).includes('same key'))).toEqual([])
    error.mockRestore()
  })

  it('titles a long jurisdiction and a long tag, which truncate', () => {
    const long = 'A'.repeat(100)
    renderDetail({ clause: makeClause({ jurisdiction: long, tags: [`${long}-tag`] }) })
    expect(screen.getByTitle(long)).toBeInTheDocument()
    expect(screen.getByTitle(`${long}-tag`)).toBeInTheDocument()
  })
})
