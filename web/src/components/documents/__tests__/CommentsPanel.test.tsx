// The comments panel (ADR 0066) as the viewer's Activity tab shows it: threads, replies, resolve,
// reactions and @mentions as before, now with a header slot for the presence strip, an empty state
// from the catalogue and a two-row composer with a primary "Comment" button. The network is MSW;
// every test answers the routes the panel reads, and a catch-all keeps the rest off the real app.
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { delay, http, HttpResponse } from 'msw'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { fixtures } from '@/test/mocks/handlers'
import { server } from '@/test/mocks/server'
import { renderWithProviders } from '@/test/renderWithProviders'

// The live channel, captured: a test plays the frames the collaboration socket relays.
const socket = vi.hoisted(() => ({
  onMessage: null as null | ((data: unknown) => void),
  opts: null as null | { docId?: string; onRevoked?: () => void },
}))
vi.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: (onMessage: (data: unknown) => void, opts: { docId?: string; onRevoked?: () => void } = {}) => {
    socket.onMessage = onMessage
    socket.opts = opts
  },
}))

import { CommentsPanel } from '../CommentsPanel'

type Wire = Record<string, unknown>
// Real ids are UUIDs, and the wire format only recognises a 36-character one.
const ALICE = '00000000-0000-4000-8000-000000000002'
const BOB = '00000000-0000-4000-8000-000000000003'
const comment = (over: Wire = {}): Wire => ({
  tenant_id: 't-1',
  id: 'c1',
  document_id: 'd1',
  author_id: ALICE,
  body: 'Please check clause 4',
  is_resolved: false,
  created_at: '2026-01-05T09:00:00Z',
  updated_at: '2026-01-05T09:00:00Z',
  ...over,
})

let comments: Wire[]
let posted: Wire[]
let resolved: string[]
let queries: string[]
let listCalls: string[]
let postDelayMs: number
// Toasts are counted: a failed action must raise exactly one (the client's and the panel's own are
// not both shown). Spied on the real sonner, which both of them import.
let toastError: MockInstance<typeof toast.error>

beforeEach(() => {
  comments = []
  posted = []
  resolved = []
  queries = []
  listCalls = []
  postDelayMs = 0
  toastError = vi.spyOn(toast, 'error').mockImplementation(() => '')
  useAuthStore.setState({ user: fixtures.user, tenantId: fixtures.tenantId, isAuthenticated: true })
  server.use(
    http.get('*/api/v1/documents/d1/comments', ({ request }) => {
      listCalls.push(new URL(request.url).searchParams.get('include_resolved') ?? '')
      return HttpResponse.json(comments)
    }),
    http.post('*/api/v1/documents/d1/comments', async ({ request }) => {
      const body = (await request.json()) as Wire
      posted.push(body)
      if (postDelayMs) await delay(postDelayMs)
      return HttpResponse.json(comment({ id: 'new', body: body.body }), { status: 201 })
    }),
    http.post('*/api/v1/comments/:id/resolve', ({ params }) => {
      resolved.push(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
    http.get('*/api/v1/comments/:id/reactions', () => HttpResponse.json([])),
    http.get('*/api/v1/auth/users/directory', ({ request }) => {
      queries.push(new URL(request.url).searchParams.get('q') ?? '')
      return HttpResponse.json({
        users: [
          { id: ALICE, email: 'alice@example.com', display_name: 'Alice' },
          { id: BOB, email: 'bob@example.com', display_name: 'Bob' },
        ],
      })
    }),
    http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
  )
})

afterEach(async () => {
  toastError.mockRestore()
  useAuthStore.setState({ user: null, tenantId: null, isAuthenticated: false })
  await i18n.changeLanguage('en')
})

const panel = (props: Partial<Parameters<typeof CommentsPanel>[0]> = {}) => <CommentsPanel documentId="d1" {...props} />

describe('<CommentsPanel> header', () => {
  it('titles the section Comments', async () => {
    renderWithProviders(panel())
    expect(await screen.findByRole('heading', { name: 'Comments' })).toBeInTheDocument()
  })

  it('shows what the caller puts in the header slot, beside the title', async () => {
    renderWithProviders(panel({ headerAddon: <span data-testid="addon">Only you are viewing</span> }))
    const header = (await screen.findByRole('heading', { name: 'Comments' })).closest('header') as HTMLElement
    expect(within(header).getByTestId('addon')).toHaveTextContent('Only you are viewing')
  })
})

describe('<CommentsPanel> empty state', () => {
  it('invites the first comment, in the catalogue\'s words', async () => {
    renderWithProviders(panel())
    expect(
      await screen.findByText('No comments yet. Start the discussion about this document.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Be the first to leave a comment.')).not.toBeInTheDocument()
  })

  it('is not shown while there are comments', async () => {
    comments = [comment()]
    renderWithProviders(panel())
    await screen.findByText('Please check clause 4')
    expect(screen.queryByText(/No comments yet/)).not.toBeInTheDocument()
  })
})

describe('<CommentsPanel> composer', () => {
  it('is two rows tall, with a primary "Comment" button that is 32px high', async () => {
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    expect(input).toHaveAttribute('rows', '2')
    const submit = screen.getByTestId('new-comment-submit')
    expect(submit).toHaveAccessibleName('Comment')
    expect(submit).toHaveClass('h-8', 'bg-primary')
  })

  it('disables Comment until there is something to say', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const submit = await screen.findByTestId('new-comment-submit')
    expect(submit).toBeDisabled()
    await user.type(screen.getByTestId('new-comment-input'), '   ')
    expect(submit).toBeDisabled()
    await user.type(screen.getByTestId('new-comment-input'), 'Looks good')
    expect(submit).toBeEnabled()
  })

  it('follows the text\'s own direction only once there is text (PF-22)', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    // Empty: the placeholder takes the page's direction, not the first strong character's.
    expect(input).not.toHaveAttribute('dir')
    await user.type(input, 'مرحبا')
    expect(input).toHaveAttribute('dir', 'auto')
    await user.clear(input)
    expect(input).not.toHaveAttribute('dir')
  })

  it('posts the comment, clears the field and loads the list again', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, 'Looks good')
    comments = [comment({ id: 'new', author_id: fixtures.userId, body: 'Looks good' })]
    await user.click(screen.getByTestId('new-comment-submit'))
    await waitFor(() => expect(posted).toEqual([{ body: 'Looks good' }]))
    await waitFor(() => expect(input).toHaveValue(''))
    expect(await screen.findByText('Looks good')).toBeInTheDocument()
  })

  it('posts with Ctrl+Enter too', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    await user.type(await screen.findByTestId('new-comment-input'), 'Quick one')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(posted).toEqual([{ body: 'Quick one' }]))
  })

  it('does not post twice when Ctrl+Enter is pressed again while the first is in flight', async () => {
    const user = userEvent.setup()
    postDelayMs = 100
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, 'Only once')
    await user.keyboard('{Control>}{Enter}{Enter}{/Control}')
    await waitFor(() => expect(input).toHaveValue(''))
    expect(posted).toEqual([{ body: 'Only once' }])
  })

  it('offers people to mention after an @, and shows the pick as @name, not the wire token', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, 'Hey @al')
    const list = await screen.findByTestId('new-comment-mentions')
    expect(queries).toContain('al')
    await user.click(within(list).getByRole('button', { name: /Alice/ }))
    expect(input).toHaveValue('Hey @Alice ')
    expect((input as HTMLTextAreaElement).value).not.toContain(ALICE)
  })

  it('still posts the wire token, so the person is notified', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, '@al')
    await user.click(within(await screen.findByTestId('new-comment-mentions')).getByRole('button', { name: /Alice/ }))
    await user.type(input, 'please check the quote')
    expect(input).toHaveValue('@Alice please check the quote')
    await user.click(screen.getByTestId('new-comment-submit'))
    await waitFor(() => expect(posted).toEqual([{ body: `@[Alice](${ALICE}) please check the quote` }]))
  })

  it('keeps the mention when text is typed before it, and drops it when its name is edited', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, '@al')
    await user.click(within(await screen.findByTestId('new-comment-mentions')).getByRole('button', { name: /Alice/ }))
    // Text typed in front of the mention leaves it a mention.
    await user.type(input, 'Hi ', { initialSelectionStart: 0, initialSelectionEnd: 0 })
    expect(input).toHaveValue('Hi @Alice ')
    await user.click(screen.getByTestId('new-comment-submit'))
    await waitFor(() => expect(posted).toEqual([{ body: `Hi @[Alice](${ALICE}) ` }]))
    posted = []
    await user.clear(input)
    await user.type(input, '@al')
    await user.click(within(await screen.findByTestId('new-comment-mentions')).getByRole('button', { name: /Alice/ }))
    // The caret is after "@Alice ": edit the name's last letter away.
    await user.type(input, '{Backspace}{Backspace}x')
    expect(input).toHaveValue('@Alicx')
    await user.click(screen.getByTestId('new-comment-submit'))
    await waitFor(() => expect(posted).toEqual([{ body: '@Alicx' }]))
  })

  // C-M-10: the pattern was ASCII letters only, so an Arabic name closed the list at its first letter.
  it('offers people to mention after an @ followed by Arabic letters, and inserts the token in their place', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, 'مرحبا @أح')
    const list = await screen.findByTestId('new-comment-mentions')
    expect(queries).toContain('أح')
    await user.click(within(list).getByRole('button', { name: /Bob/ }))
    expect(input).toHaveValue('مرحبا @Bob ')
  })
})

describe('<CommentsPanel> threads', () => {
  beforeEach(() => {
    comments = [
      comment(),
      comment({ id: 'r1', parent_comment_id: 'c1', author_id: fixtures.userId, body: 'Fixed', created_at: '2026-01-05T10:00:00Z' }),
    ]
  })

  it('shows the thread with its author name and reply', async () => {
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    expect(within(thread).getByText('Alice')).toBeInTheDocument()
    expect(within(thread).getByText('Please check clause 4')).toBeInTheDocument()
    expect(within(thread).getByText('Fixed')).toBeInTheDocument()
  })

  it('takes each comment\'s direction from its own text', async () => {
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    expect(within(thread).getByText('Please check clause 4').closest('p')).toHaveAttribute('dir', 'auto')
  })

  it('resolves a thread', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const button = await screen.findByTestId('resolve-c1')
    expect(button).toHaveTextContent('Mark resolved')
    await user.click(button)
    await waitFor(() => expect(resolved).toEqual(['c1']))
  })

  it('says a resolved thread can be reopened', async () => {
    comments = [comment({ is_resolved: true })]
    renderWithProviders(panel())
    expect(await screen.findByTestId('resolve-c1')).toHaveTextContent('Resolved — click to reopen')
  })

  it('opens a reply composer with its own button, and keeps the ids', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    await user.click(within(thread).getByRole('button', { name: 'Reply' }))
    const input = within(thread).getByTestId('reply-c1-input')
    expect(input).toHaveAttribute('rows', '2')
    expect(input).not.toHaveAttribute('dir')
    expect(within(thread).getByTestId('reply-c1-submit')).toHaveAccessibleName('Send reply')
  })

  it("marks the reactions the signed-in user left as pressed (C-M-10)", async () => {
    server.use(
      http.get('*/api/v1/comments/c1/reactions', () =>
        HttpResponse.json([
          { emoji: '👍', count: 2, users: [fixtures.userId, ALICE] },
          { emoji: '🎉', count: 1, users: [ALICE] },
        ]),
      ),
    )
    renderWithProviders(panel())
    const bar = within(await screen.findByTestId('thread-c1')).getByTestId('reactions-c1')
    expect(await within(bar).findByTestId('reaction-c1-👍')).toHaveAttribute('aria-pressed', 'true')
    expect(within(bar).getByTestId('reaction-c1-🎉')).toHaveAttribute('aria-pressed', 'false')
  })

  it('offers the reaction picker', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    const add = within(within(thread).getByTestId('reactions-c1')).getByRole('button', { name: 'Add reaction' })
    await user.click(add)
    expect(within(thread).getByRole('button', { name: '👍' })).toBeInTheDocument()
  })

  it('lets only the author delete a comment', async () => {
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    // Alice's root has none; the signed-in user's reply has one.
    expect(within(thread).getAllByRole('button', { name: 'Delete your comment' })).toHaveLength(1)
  })

  it('asks for the resolved threads too when "Show resolved" is ticked', async () => {
    const user = userEvent.setup()
    renderWithProviders(panel())
    await screen.findByTestId('thread-c1')
    expect(listCalls).toEqual([''])
    const toggle = screen.getByRole('checkbox', { name: 'Show resolved' })
    expect(toggle).not.toBeChecked()
    await user.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(listCalls).toContain('true'))
  })
})

describe('<CommentsPanel> a failed action raises one toast', () => {
  const fail = (status = 500) => HttpResponse.json({ error: 'Database unavailable' }, { status })

  it('for a comment that could not be posted, keeping what was typed', async () => {
    const user = userEvent.setup()
    server.use(http.post('*/api/v1/documents/d1/comments', () => fail()))
    renderWithProviders(panel())
    const input = await screen.findByTestId('new-comment-input')
    await user.type(input, 'Looks good')
    await user.click(screen.getByTestId('new-comment-submit'))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('new-comment-submit')).toBeEnabled())
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('Database unavailable')
    expect(input).toHaveValue('Looks good')
  })

  it('for a reply that could not be posted', async () => {
    const user = userEvent.setup()
    comments = [comment()]
    server.use(http.post('*/api/v1/comments/c1/replies', () => fail(403)))
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    await user.click(within(thread).getByRole('button', { name: 'Reply' }))
    await user.type(within(thread).getByTestId('reply-c1-input'), 'Thanks')
    await user.click(within(thread).getByTestId('reply-c1-submit'))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    await waitFor(() => expect(within(thread).getByTestId('reply-c1-submit')).toBeEnabled())
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('Database unavailable')
  })

  it('for a comment that could not be deleted', async () => {
    const user = userEvent.setup()
    comments = [comment({ author_id: fixtures.userId })]
    server.use(http.delete('*/api/v1/comments/c1', () => fail()))
    const { client } = renderWithProviders(panel())
    await user.click(await screen.findByRole('button', { name: 'Delete your comment' }))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    // Both toasts (the client's and the panel's) are raised before the mutation settles.
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('Database unavailable')
  })

  it('for a thread that could not be resolved', async () => {
    const user = userEvent.setup()
    comments = [comment()]
    server.use(http.post('*/api/v1/comments/c1/resolve', () => fail()))
    const { client } = renderWithProviders(panel())
    await user.click(await screen.findByTestId('resolve-c1'))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('Database unavailable')
  })

  it('for a reaction that could not be added', async () => {
    const user = userEvent.setup()
    comments = [comment()]
    server.use(http.post('*/api/v1/comments/c1/reactions', () => fail()))
    const { client } = renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    await user.click(within(thread).getByRole('button', { name: 'Add reaction' }))
    await user.click(within(thread).getByRole('button', { name: '👍' }))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    await waitFor(() => expect(client.isMutating()).toBe(0))
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('Database unavailable')
  })
})

// CB-3: the collaboration socket relays comment frames scoped to a document. Any of the three for
// this document makes the list stale; another document's frames are not this panel's; a revoked
// subscription refetches, so the REST permission check decides what stays visible (C-M-15).
describe('<CommentsPanel> live updates', () => {
  it('subscribes for this document', async () => {
    renderWithProviders(panel())
    await screen.findByTestId('comments-list')
    expect(socket.opts?.docId).toBe('d1')
  })

  it.each(['comment_added', 'comment_updated', 'comment_deleted'])('reads the list again on %s for this document', async (type) => {
    renderWithProviders(panel())
    await waitFor(() => expect(listCalls).toHaveLength(1))
    comments = [comment({ body: 'Arrived live' })]
    act(() => socket.onMessage?.({ type, doc_id: 'd1', comment_id: 'c1' }))
    expect(await screen.findByText('Arrived live')).toBeInTheDocument()
    expect(listCalls).toHaveLength(2)
  })

  // A wrong refetch is a request that arrives after the frame, not at it: the test waits for one valid
  // frame's refetch to land (final re-review C-N-2) and counts them all, so an extra one is seen.
  it("ignores another document's frames and frames of other kinds", async () => {
    const { client } = renderWithProviders(panel())
    await waitFor(() => expect(listCalls).toHaveLength(1))
    act(() => socket.onMessage?.({ type: 'comment_added', doc_id: 'd2' }))
    act(() => socket.onMessage?.({ type: 'presence', doc_id: 'd1' }))
    act(() => socket.onMessage?.('not a frame'))
    // Nothing is fetching: a refetch would have started at the frame.
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(listCalls).toHaveLength(1)

    // One frame for this document: exactly one more read, which shows what it brought.
    comments = [comment({ body: 'Arrived live' })]
    act(() => socket.onMessage?.({ type: 'comment_added', doc_id: 'd1' }))
    expect(await screen.findByText('Arrived live')).toBeInTheDocument()
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(listCalls).toHaveLength(2)
  })

  it("reads a comment's reactions again when a frame names it", async () => {
    let reactionReads = 0
    comments = [comment()]
    server.use(
      http.get('*/api/v1/comments/c1/reactions', () => {
        reactionReads++
        return HttpResponse.json([])
      }),
    )
    renderWithProviders(panel())
    await screen.findByTestId('thread-c1')
    await waitFor(() => expect(reactionReads).toBe(1))
    act(() => socket.onMessage?.({ type: 'comment_updated', doc_id: 'd1', comment_id: 'c1' }))
    await waitFor(() => expect(reactionReads).toBe(2))
  })

  it('reads the list again when the server revokes the subscription', async () => {
    renderWithProviders(panel())
    await waitFor(() => expect(listCalls).toHaveLength(1))
    act(() => socket.opts?.onRevoked?.())
    await waitFor(() => expect(listCalls).toHaveLength(2))
  })
})

describe('<CommentsPanel> in Arabic', () => {
  it('reads from the Arabic catalogue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    comments = [comment()]
    renderWithProviders(panel())
    const c = arDocuments.viewer.comments
    expect(await screen.findByRole('heading', { name: c.title })).toBeInTheDocument()
    expect(screen.getByTestId('new-comment-submit')).toHaveAccessibleName(c.submit)
    expect(await screen.findByTestId('resolve-c1')).toHaveTextContent(c.mark_resolved)
    expect(screen.getByRole('checkbox', { name: c.show_resolved })).toBeInTheDocument()
  })

  // QA 2026-11-07: "+971…" read "…971+" inside an Arabic sentence.
  it('holds a phone number and an email in an Arabic comment left to right, mentions untouched', async () => {
    document.documentElement.setAttribute('dir', 'rtl')
    await i18n.changeLanguage('ar')
    comments = [comment({ body: 'اتصل على +971 55 808 6462 أو sales@acme.ae' })]
    renderWithProviders(panel())
    const thread = await screen.findByTestId('thread-c1')
    const p = [...thread.querySelectorAll('p')].find((el) => el.textContent?.startsWith('اتصل على'))
    if (!p) throw new Error('the comment body is not shown')
    expect([...p.querySelectorAll('bdi[dir="ltr"]')].map((b) => b.textContent)).toEqual(['+971 55 808 6462', 'sales@acme.ae'])
    expect(p).toHaveTextContent('اتصل على +971 55 808 6462 أو sales@acme.ae')
    document.documentElement.removeAttribute('dir')
  })

  it('shows the Arabic empty state', async () => {
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderWithProviders(panel())
    expect(await screen.findByText(arDocuments.viewer.comments.empty)).toBeInTheDocument()
  })
})

describe('<CommentsPanel> accessibility (axe x3)', () => {
  it('has no violations empty or with a thread, in light, dark and RTL', async () => {
    for (const list of [[], [comment(), comment({ id: 'r1', parent_comment_id: 'c1', body: 'Done' })]]) {
      comments = list
      for (const mode of AXE_MODES) {
        const r = renderWithProviders(inMode(panel({ headerAddon: <span>Only you are viewing</span> }), mode))
        await screen.findByRole('heading', { name: 'Comments' })
        if (list.length > 0) await screen.findByTestId('thread-c1')
        else await screen.findByText(/No comments yet/)
        await expectNoAxeViolations(r.container)
        r.unmount()
      }
    }
  })
})
