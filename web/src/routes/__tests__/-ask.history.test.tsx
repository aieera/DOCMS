// The Ask page's past questions: the list beside the chat (and in the sheet on a narrow screen), and
// opening a conversation from it. On a real router, as in -ask.page.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    createFileRoute: (p: string) => (opts: Record<string, unknown>) =>
      actual.createRoute({
        getParentRoute: () => actual.createRootRoute(), path: p.replace('/_authenticated', ''), ...opts,
      } as never),
  }
})

vi.mock('@/api/doc-qa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/doc-qa')>()),
  streamQA: vi.fn(() => Promise.resolve()),
  getAskHistory: vi.fn(),
}))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn() }))
vi.mock('@/api/search', () => ({ search: vi.fn(() => Promise.reject(new Error('off'))) }))
vi.mock('@/lib/notify', () => ({ notify: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

import { getAskHistory, streamQA } from '@/api/doc-qa'
import { getWorkspaces } from '@/api/workspaces'
import { notify } from '@/lib/notify'
import { announced, answerWith, box, conv, done, message, plain, renderAsk, scope } from './-askPage'

const WORKSPACES = [{ id: 'ws-1', name: 'Contracts' }] as Awaited<ReturnType<typeof getWorkspaces>>

const GIFTS = conv('c-gifts', 'Gifts over 100 EUR', { updated_at: '2026-10-27T09:00:00' })
const RENEWAL = conv('c-renew', 'Renewal dates', { updated_at: '2026-10-27T11:30:00', scope: 'workspace', workspace_id: 'ws-1' })
const OLD = conv('c-old', 'Old tenders', { updated_at: '2026-10-20T11:30:00' })
const LIST = [RENEWAL, GIFTS, OLD]

/** The list, and each conversation's messages by id; an id missing here fails to open. */
function history(threads: Record<string, ReturnType<typeof message>[]> = {}, list = LIST) {
  vi.mocked(getAskHistory).mockImplementation(async (params) => {
    if (!params?.conversationId) return { conversations: list }
    const messages = threads[params.conversationId]
    if (!messages) throw new Error('nope')
    return { conversations: list, messages }
  })
}

const item = (id: string) => screen.getByTestId(`ask-conv-${id}`)
const heading = () => screen.getByRole('heading', { level: 1 })
const openedCalls = () =>
  vi.mocked(getAskHistory).mock.calls.filter(([p]) => p?.conversationId).map(([p]) => p?.conversationId)

beforeEach(() => {
  // Date alone: user-event and the query client keep their real timers (PF-44).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 27, 15, 0))
  vi.mocked(notify.error).mockClear()
  vi.mocked(notify.info).mockClear()
  vi.mocked(streamQA).mockReset().mockResolvedValue(undefined)
  vi.mocked(getWorkspaces).mockReset().mockResolvedValue(WORKSPACES)
  vi.mocked(getAskHistory).mockReset()
  history()
})

afterEach(() => { vi.useRealTimers() })

describe('/ask — past questions', () => {
  it('groups them under Today and Earlier', async () => {
    await renderAsk()
    const today = await screen.findByRole('group', { name: 'Today' })
    expect(within(today).getAllByRole('button')).toHaveLength(2)
    expect(within(screen.getByRole('group', { name: 'Earlier' })).getAllByRole('button')).toHaveLength(1)
  })

  it('says when each was last updated: the time today, "Yesterday", then the date', async () => {
    const yesterday = conv('c-day', 'Holiday policy', { updated_at: '2026-10-26T11:30:00' })
    history({}, [GIFTS, yesterday, OLD])
    await renderAsk()
    expect(await screen.findByTestId('ask-conv-c-day')).toHaveTextContent('Yesterday')
    expect(item('c-gifts')).toHaveTextContent('9:00 AM')
    expect(item('c-old')).toHaveTextContent('Oct 20')
  })

  it('filters by title, and says so when nothing matches', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    const filter = screen.getByRole('searchbox', { name: 'Search past questions' })
    await user.type(filter, 'gifts')
    expect(item('c-gifts')).toBeInTheDocument()
    expect(screen.queryByTestId('ask-conv-c-renew')).not.toBeInTheDocument()
    expect(screen.queryByTestId('ask-conv-c-old')).not.toBeInTheDocument()
    await user.clear(filter)
    await user.type(filter, 'zzz')
    expect(screen.getByText('No past questions match.')).toBeInTheDocument()
  })

  it('reports a list that failed to load, never as an empty one, and Retry loads it', async () => {
    vi.mocked(getAskHistory).mockRejectedValueOnce(new Error('down'))
    const user = userEvent.setup()
    await renderAsk()
    expect(await screen.findByText("Couldn't load your past questions")).toBeInTheDocument()
    expect(screen.queryByText('No past questions yet.')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('ask-conv-c-gifts')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load your past questions")).not.toBeInTheDocument()
  })

  it('asks for the list without the global error toast: the page reports the failure itself', async () => {
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    expect(getAskHistory).toHaveBeenCalledWith(undefined, { suppressErrorToast: true })
  })

  it('keeps the list on screen when a refetch fails: it has rows to show', async () => {
    answerWith([done({ full_text: 'Yes.' })])
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    vi.mocked(getAskHistory).mockRejectedValueOnce(new Error('down'))
    await user.type(box(), 'Anything?{Enter}')
    await waitFor(() => expect(vi.mocked(getAskHistory).mock.calls.length).toBeGreaterThan(1))
    await screen.findByText('Yes.')
    expect(item('c-gifts')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load your past questions")).not.toBeInTheDocument()
  })
})

describe('/ask — opening a conversation', () => {
  it('loads and shows its messages, and marks it as the open one', async () => {
    history({ 'c-renew': [message('m1', 'user', 'When do they renew?'), message('m2', 'assistant', 'In March.')] })
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c-renew'))

    expect(getAskHistory).toHaveBeenCalledWith({ conversationId: 'c-renew' }, { suppressErrorToast: true })
    expect(await screen.findByText('In March.')).toBeInTheDocument()
    expect(screen.getByTestId('ask-msg-user')).toHaveTextContent('When do they renew?')
    expect(heading()).toHaveTextContent('Renewal dates')
    expect(item('c-renew')).toHaveAttribute('aria-pressed', 'true')
    expect(item('c-renew')).toHaveFocus()
    expect(scope()).toBeDisabled()
    expect(scope()).toHaveTextContent('Contracts')
    expect(plain(announced().textContent)).toBe('Opened Renewal dates')
  })

  it('shows three skeleton turns and a busy thread while it loads, with no sending meanwhile', async () => {
    let release: (v: Awaited<ReturnType<typeof getAskHistory>>) => void = () => {}
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    vi.mocked(getAskHistory).mockImplementationOnce(() => new Promise((r) => { release = r }))
    await user.click(item('c-gifts'))
    expect(screen.getAllByTestId('ask-skeleton-turn')).toHaveLength(3)
    expect(screen.getByTestId('ask-thread')).toHaveAttribute('aria-busy', 'true')
    await user.type(box(), 'Too soon{Enter}')
    expect(streamQA).not.toHaveBeenCalled()
    expect(box()).toHaveValue('Too soon')
    await act(async () => { release({ conversations: LIST, messages: [message('m1', 'assistant', 'Loaded.')] }) })
    expect(await screen.findByText('Loaded.')).toBeInTheDocument()
  })

  it('goes back to the open conversation when another fails to load, with one notice', async () => {
    history({ 'c-renew': [message('m1', 'assistant', 'In March.')] })
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c-renew'))
    await screen.findByText('In March.')

    await user.click(item('c-gifts'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith("Couldn't load that conversation")
    expect(screen.getByText('In March.')).toBeInTheDocument()
    expect(heading()).toHaveTextContent('Renewal dates')
    expect(item('c-renew')).toHaveAttribute('aria-pressed', 'true')
    expect(item('c-gifts')).toHaveAttribute('aria-pressed', 'false')
    expect(scope()).toHaveTextContent('Contracts')
  })

  it('a row that failed to open can be pressed again: nothing stays selected on it', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c-gifts'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(heading()).toHaveTextContent('New question')
    expect(scope()).toBeEnabled()
    expect(item('c-gifts')).toHaveAttribute('aria-pressed', 'false')

    history({ 'c-gifts': [message('m1', 'assistant', 'Over 100 EUR needs approval.')] })
    await user.click(item('c-gifts'))
    expect(await screen.findByText('Over 100 EUR needs approval.')).toBeInTheDocument()
    expect(openedCalls()).toEqual(['c-gifts', 'c-gifts'])
  })

  it('a click on another row while one loads wins, whichever answer lands last', async () => {
    const replies: Record<string, (v: Awaited<ReturnType<typeof getAskHistory>>) => void> = {}
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    vi.mocked(getAskHistory).mockImplementation((p) => new Promise((r) => { replies[p?.conversationId ?? ''] = r }))
    await user.click(item('c-gifts'))
    await user.click(item('c-old'))
    await act(async () => { replies['c-old']({ conversations: LIST, messages: [message('m2', 'assistant', 'Tenders.')] }) })
    await act(async () => { replies['c-gifts']({ conversations: LIST, messages: [message('m1', 'assistant', 'Gifts.')] }) })
    expect(screen.getByText('Tenders.')).toBeInTheDocument()
    expect(screen.queryByText('Gifts.')).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('Old tenders')
  })

  it('a failure after a run of clicks goes back to what was on screen, not to the row in between', async () => {
    const rejects: Record<string, (e: Error) => void> = {}
    history({ 'c-renew': [message('m1', 'assistant', 'In March.')] })
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c-renew'))
    await screen.findByText('In March.')
    vi.mocked(getAskHistory).mockImplementation((p) => new Promise((_r, reject) => { rejects[p?.conversationId ?? ''] = reject }))
    await user.click(item('c-gifts'))
    await user.click(item('c-old'))
    await act(async () => { rejects['c-gifts'](new Error('stale')) })
    expect(notify.error).not.toHaveBeenCalled()
    await act(async () => { rejects['c-old'](new Error('down')) })
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(heading()).toHaveTextContent('Renewal dates')
    expect(screen.getByText('In March.')).toBeInTheDocument()
  })

  it('New question drops an open that is still loading', async () => {
    let release: (v: Awaited<ReturnType<typeof getAskHistory>>) => void = () => {}
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    vi.mocked(getAskHistory).mockImplementationOnce(() => new Promise((r) => { release = r }))
    await user.click(item('c-gifts'))
    await user.click(screen.getByTestId('ask-new-chat'))
    await act(async () => { release({ conversations: LIST, messages: [message('m1', 'assistant', 'Late.')] }) })
    expect(screen.queryByText('Late.')).not.toBeInTheDocument()
    expect(heading()).toHaveTextContent('New question')
    expect(screen.queryAllByTestId('ask-skeleton-turn')).toHaveLength(0)
  })

  it('names a stored workspace that is not in the list "Workspace", never "undefined"', async () => {
    const lost = conv('c-lost', 'Lost workspace', { scope: 'workspace', workspace_id: 'ws-gone', updated_at: '2026-10-27T09:00:00' })
    history({ 'c-lost': [message('m1', 'assistant', 'Still here.')] }, [lost])
    const user = userEvent.setup()
    await renderAsk()
    expect(await screen.findByTestId('ask-conv-c-lost')).toHaveTextContent('Workspace')
    await user.click(item('c-lost'))
    await screen.findByText('Still here.')
    expect(scope()).toHaveTextContent('Workspace')
    expect(document.body.textContent).not.toContain('undefined')
  })
})

describe('/ask — past questions in the sheet', () => {
  const openSheet = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByTestId('ask-history-open'))
    return screen.findByRole('dialog', { name: 'Past questions' })
  }

  it('never holds two lists: the side column leaves while the sheet is open, and comes back', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    const dialog = await openSheet(user)
    expect(screen.getAllByTestId('ask-conv-c-gifts')).toHaveLength(1)
    expect(screen.getAllByTestId('ask-new-chat')).toHaveLength(1)
    expect(within(dialog).getByTestId('ask-conv-c-gifts')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getAllByTestId('ask-conv-c-gifts')).toHaveLength(1))
  })

  it('opening a conversation closes the sheet and shows it, focus back on the trigger', async () => {
    history({ 'c-gifts': [message('m1', 'assistant', 'Over 100 EUR needs approval.')] })
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    const dialog = await openSheet(user)
    await user.click(within(dialog).getByTestId('ask-conv-c-gifts'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('Over 100 EUR needs approval.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('ask-history-open')).toHaveFocus())
  })

  it('New question closes the sheet and lands in the composer', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c-gifts')
    const dialog = await openSheet(user)
    await user.click(within(dialog).getByTestId('ask-new-chat'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(box()).toHaveFocus())
  })
})
