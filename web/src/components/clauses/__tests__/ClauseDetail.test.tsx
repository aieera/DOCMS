import { createRef } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { getClauseVariations } from '@/api/clauses'
import { copyText } from '@/lib/clipboard'
import { notify } from '@/lib/notify'
import { renderWithProviders } from '@/test/renderWithProviders'
import { ClauseDetail } from '../ClauseDetail'
import { APPROVED_AT, makeClause, makeVariations, plain } from './clauseDetail.fixtures'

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

// The two section keys are off in the build; a test turns one on to see its section.
const caps = vi.hoisted(() => ({ on: new Set<string>() }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => caps.on.has(cap) || actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: React.ReactNode; fallback?: React.ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

const waiting = () => vi.mocked(getClauseVariations).mockReturnValue(new Promise(() => {}))

beforeEach(() => {
  caps.on.clear()
  vi.mocked(getClauseVariations).mockReset().mockResolvedValue(makeVariations(2))
  vi.mocked(copyText).mockReset().mockResolvedValue(undefined)
  vi.mocked(notify.error).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

function renderDetail(over: Partial<React.ComponentProps<typeof ClauseDetail>> = {}) {
  const fns = { onEdit: vi.fn(), onApprove: vi.fn(), onRevoke: vi.fn(), onDelete: vi.fn(), onClose: vi.fn(), onEscape: vi.fn() }
  const view = renderWithProviders(<ClauseDetail clause={makeClause()} canManage={false} {...fns} {...over} />)
  return { ...fns, ...view }
}

// The meta is one line whose version and dates are bidi-isolated, so match it by its plain text.
const metaOf = () =>
  screen.getByText((_content, el) => el?.tagName === 'P' && plain(el.textContent).startsWith('v3 · Updated'))
const footerOf = () => screen.getByTestId('clause-detail-footer')

describe('ClauseDetail — header', () => {
  it('names the pane, and the name is a focusable heading that reads in its own direction', () => {
    const headingRef = createRef<HTMLHeadingElement>()
    renderDetail({ headingRef })
    expect(screen.getByRole('complementary', { name: 'Clause details' })).toBeInTheDocument()
    const h = screen.getByRole('heading', { level: 2, name: 'Mutual NDA' })
    expect(h).toHaveAttribute('dir', 'auto')
    expect(h).toHaveAttribute('tabindex', '-1')
    expect(headingRef.current).toBe(h)
  })

  it('shows the jurisdiction, the status and every tag', () => {
    renderDetail()
    expect(screen.getByText('US-CA')).toBeInTheDocument()
    expect(screen.getByTestId('status-badge')).toHaveAttribute('data-state', 'draft')
    expect(screen.getByText('Draft')).toBeInTheDocument()
    expect(screen.getByText('nda')).toBeInTheDocument()
    expect(screen.getByText('mutual')).toBeInTheDocument()
  })

  it('shows Approved, with the date, once the clause is approved', () => {
    renderDetail({ clause: makeClause({ approved_at: APPROVED_AT }) })
    expect(screen.getByTestId('status-badge')).toHaveAttribute('data-state', 'approved')
    expect(screen.getByText('Approved')).toBeInTheDocument()
    expect(plain(metaOf().textContent)).toBe('v3 · Updated Oct 27, 2026 · Approved Oct 28, 2026')
  })

  it('leaves out an empty jurisdiction', () => {
    renderDetail({ clause: makeClause({ jurisdiction: '' }) })
    expect(screen.queryByText('US-CA')).not.toBeInTheDocument()
  })

  it('adds "Used in 2 documents" to the meta once usage has loaded', async () => {
    renderDetail()
    expect(plain(metaOf().textContent)).toBe('v3 · Updated Oct 27, 2026')
    await waitFor(() => expect(plain(metaOf().textContent)).toBe('v3 · Updated Oct 27, 2026 · Used in 2 documents'))
  })

  it('counts a document, and reads a count the gateway sent as a string', async () => {
    vi.mocked(getClauseVariations).mockResolvedValue({ ...makeVariations(1), total_documents: '1' as unknown as number })
    renderDetail()
    await waitFor(() => expect(plain(metaOf().textContent)).toContain('· Used in 1 document'))
    expect(plain(metaOf().textContent)).not.toContain('documents')
  })

  it('does not mention usage while it loads, or when it failed', async () => {
    waiting()
    const first = renderDetail()
    expect(plain(metaOf().textContent)).toBe('v3 · Updated Oct 27, 2026')
    first.unmount()

    vi.mocked(getClauseVariations).mockRejectedValue(new Error('boom'))
    renderDetail()
    await screen.findByText("Couldn't load usage.")
    expect(plain(metaOf().textContent)).toBe('v3 · Updated Oct 27, 2026')
  })

  it('asks the service once for both the meta and the Used in section', async () => {
    renderDetail()
    await screen.findByRole('link', { name: 'Contract 1.pdf' })
    await waitFor(() => expect(plain(metaOf().textContent)).toContain('Used in 2 documents'))
    expect(getClauseVariations).toHaveBeenCalledTimes(1)
  })

  it('shows Close, for the layouts where the pane is not permanent, and it closes', async () => {
    const user = userEvent.setup()
    const { onClose } = renderDetail()
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('min-[901px]:hidden')
    await user.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('ClauseDetail — standard wording', () => {
  const BODY = 'Line one.\n\nLine two, 1 < 2.'

  it('keeps the lines of the wording and lets it read in its own direction', () => {
    renderDetail({ clause: makeClause({ body_text: BODY }) })
    expect(screen.getByRole('heading', { level: 3, name: 'Standard wording' })).toBeInTheDocument()
    const quote = document.querySelector('blockquote') as HTMLElement
    expect(quote.textContent).toBe(BODY)
    expect(quote).toHaveAttribute('dir', 'auto')
    expect(quote).toHaveClass('whitespace-pre-wrap')
  })

  it('counts the characters, with grouping and a singular', () => {
    const { unmount } = renderDetail({ clause: makeClause({ body_text: 'a'.repeat(1234) }) })
    expect(screen.getByText('1,234 characters')).toBeInTheDocument()
    unmount()
    renderDetail({ clause: makeClause({ body_text: 'a' }) })
    expect(screen.getByText('1 character')).toBeInTheDocument()
  })

  it('Copy puts the wording on the clipboard, says "Copied" politely, and goes back after 2 seconds', async () => {
    // Testing Library only drains fake timers for Jest, so the clock is driven by hand here.
    vi.useFakeTimers()
    renderDetail({ clause: makeClause({ body_text: BODY }) })
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(copyText).toHaveBeenCalledWith(BODY)

    const said = screen.getByText('Copied')
    expect(said).toHaveAttribute('aria-live', 'polite')
    await act(async () => { await vi.advanceTimersByTimeAsync(1999) })
    expect(screen.getByText('Copied')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(screen.queryByText('Copied')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('reports a copy that was refused, once, and does not say "Copied"', async () => {
    vi.mocked(copyText).mockRejectedValue(new Error('denied'))
    const user = userEvent.setup()
    renderDetail()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith('Copy failed')
    expect(screen.queryByText('Copied')).not.toBeInTheDocument()
  })
})

describe('ClauseDetail — hidden sections (no copy for hidden features)', () => {
  const text = { fallback_position: 'Accept a one-year term.', guidance: 'Use with vendors under $10k.' }

  it('leaves out Fallback position and When to use it while their keys are off, even with text', () => {
    renderDetail({ clause: makeClause(text) })
    expect(screen.queryByRole('heading', { name: 'Fallback position' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'When to use it' })).not.toBeInTheDocument()
    expect(screen.queryByText(text.fallback_position)).not.toBeInTheDocument()
    expect(screen.queryByText(text.guidance)).not.toBeInTheDocument()
  })

  it('shows each one when its key is on and the clause has the text', () => {
    caps.on.add('clauses.fallback').add('clauses.guidance')
    renderDetail({ clause: makeClause(text) })
    expect(screen.getByRole('heading', { name: 'Fallback position' })).toBeInTheDocument()
    expect(screen.getByText(text.fallback_position)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'When to use it' })).toBeInTheDocument()
    expect(screen.getByText(text.guidance)).toBeInTheDocument()
  })

  it('shows nothing for a key that is on when the clause has no text for it', () => {
    caps.on.add('clauses.fallback').add('clauses.guidance')
    renderDetail({ clause: makeClause() })
    expect(screen.queryByRole('heading', { name: 'Fallback position' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'When to use it' })).not.toBeInTheDocument()
  })

  it('turns one key on without the other', () => {
    caps.on.add('clauses.guidance')
    renderDetail({ clause: makeClause(text) })
    expect(screen.queryByText(text.fallback_position)).not.toBeInTheDocument()
    expect(screen.getByText(text.guidance)).toBeInTheDocument()
  })
})

describe('ClauseDetail — footer', () => {
  it('lets an admin approve a draft, and offers no Revoke', async () => {
    const user = userEvent.setup()
    const { onApprove } = renderDetail({ canManage: true })
    expect(screen.queryByRole('button', { name: 'Revoke approval' })).not.toBeInTheDocument()
    expect(footerOf()).not.toHaveAttribute('aria-busy')
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('lets an admin revoke an approved clause, and offers no Approve', async () => {
    const user = userEvent.setup()
    const { onRevoke } = renderDetail({ canManage: true, clause: makeClause({ approved_at: APPROVED_AT }) })
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Revoke approval' }))
    expect(onRevoke).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a draft', makeClause()],
    ['an approved clause', makeClause({ approved_at: APPROVED_AT })],
  ])('shows a member neither Approve nor Revoke on %s', (_name, clause) => {
    renderDetail({ clause })
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revoke approval' })).not.toBeInTheDocument()
  })

  it('lets everyone edit', async () => {
    const user = userEvent.setup()
    const { onEdit } = renderDetail()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('keeps Copy wording and a destructive Delete in the More menu, Delete last behind a separator', async () => {
    const user = userEvent.setup()
    const { onDelete } = renderDetail()
    await user.click(screen.getByRole('button', { name: (n) => plain(n) === 'More actions for Mutual NDA' }))
    const items = screen.getAllByRole('menuitem')
    expect(items.map((i) => i.textContent)).toEqual(['Copy wording', 'Delete'])
    expect(screen.getAllByRole('separator')).toHaveLength(1)
    expect(items[1]).toHaveClass('text-destructive')

    await user.click(items[1])
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
  })

  it('copies from the More menu too', async () => {
    const user = userEvent.setup()
    renderDetail()
    await user.click(screen.getByRole('button', { name: (n) => plain(n).startsWith('More actions for') }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy wording' }))
    expect(copyText).toHaveBeenCalledWith(makeClause().body_text)
  })

  it('holds Approve, Revoke and Edit while busy without disabling them, and marks the footer busy', () => {
    const { unmount } = renderDetail({ canManage: true, busy: true })
    expect(screen.getByRole('button', { name: 'Approve' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-disabled', 'true')
    expect(footerOf()).toHaveAttribute('aria-busy', 'true')
    unmount()

    renderDetail({ canManage: true, busy: true, clause: makeClause({ approved_at: APPROVED_AT }) })
    expect(screen.getByRole('button', { name: 'Revoke approval' })).toHaveAttribute('aria-disabled', 'true')
  })
})
