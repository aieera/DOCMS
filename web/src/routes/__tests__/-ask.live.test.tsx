// The Ask page while an answer is on its way: the busy guards, what is announced, and the thread
// following the newest text. On a real router, as in -ask.page.test.tsx.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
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
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn(() => Promise.resolve([])) }))
vi.mock('@/api/search', () => ({ search: vi.fn(() => Promise.reject(new Error('off'))) }))
vi.mock('@/lib/notify', () => ({ notify: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

import { getAskHistory, streamQA } from '@/api/doc-qa'
import { notify } from '@/lib/notify'
import { announced, answerWith, box, conv, done, message, openStream, renderAsk, scope } from './-askPage'

const CONV = conv('c1', 'Renewal dates', { updated_at: '2026-10-27T09:00:00' })

const sent = () => vi.mocked(streamQA).mock.calls.map(([p]) => p.question)
const turn = () => screen.getByTestId('ask-msg-assistant')
const BUSY: [string, { id: string }] = ['Wait for the current answer to finish.', { id: 'ask-busy' }]
const reads = (id: string) => vi.mocked(getAskHistory).mock.calls.filter(([p]) => p?.conversationId === id).length

beforeEach(() => {
  vi.mocked(notify.info).mockClear()
  vi.mocked(notify.error).mockClear()
  vi.mocked(streamQA).mockReset().mockResolvedValue(undefined)
  vi.mocked(getAskHistory).mockReset().mockImplementation(async (p) => (
    p?.conversationId
      ? { conversations: [CONV], messages: [message('m1', 'assistant', 'From the past.')] }
      : { conversations: [CONV] }
  ))
})

describe('/ask — while an answer streams', () => {
  it('New question and opening a conversation wait, with a word, and the thread stays', async () => {
    const stream = openStream()
    const user = userEvent.setup()
    await renderAsk()
    await screen.findByTestId('ask-conv-c1')
    await user.type(box(), 'Streaming?{Enter}')
    await act(async () => { stream.emit({ type: 'chunk', text: 'So far' }) })

    await user.click(screen.getByTestId('ask-new-chat'))
    expect(notify.info).toHaveBeenLastCalledWith(...BUSY)
    await user.click(screen.getByTestId('ask-conv-c1'))
    expect(notify.info).toHaveBeenCalledTimes(2)
    expect(getAskHistory).not.toHaveBeenCalledWith({ conversationId: 'c1' }, expect.anything())
    expect(screen.getByTestId('ask-msg-user')).toHaveTextContent('Streaming?')
    expect(turn()).toHaveTextContent('So far')
  })

  it('Try again on an older turn waits too, with the same word', async () => {
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByRole('alert')
    openStream()
    await user.type(box(), 'Second?{Enter}')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(notify.info).toHaveBeenCalledWith(...BUSY)
    expect(sent()).toEqual(['First?', 'Second?'])
  })

  it('once it ends New question clears the thread and the composer, frees the scope and focuses the box', async () => {
    const stream = openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Streaming?{Enter}')
    await act(async () => {
      stream.emit({ type: 'conversation', conversation_id: 'c9' })
      stream.emit(done({ full_text: 'Done.' }))
      stream.finish()
    })
    await waitFor(() => expect(scope()).toBeDisabled())
    await user.type(box(), 'Half a follow-up')
    await user.click(screen.getByTestId('ask-new-chat'))
    expect(notify.info).not.toHaveBeenCalled()
    expect(screen.queryByTestId('ask-msg-user')).not.toBeInTheDocument()
    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    expect(scope()).toBeEnabled()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('New question')
  })
})

describe('/ask — a press on the open conversation', () => {
  it('reloads it: an answer that finished after a dropped stream comes back', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c1'))
    await screen.findByText('From the past.')
    vi.mocked(getAskHistory).mockImplementation(async () => (
      { conversations: [CONV], messages: [message('m2', 'assistant', 'Finished on the server.')] }
    ))
    await user.click(screen.getByTestId('ask-conv-c1'))
    expect(await screen.findByText('Finished on the server.')).toBeInTheDocument()
    expect(reads('c1')).toBe(2)
    expect(screen.getByTestId('ask-conv-c1')).toHaveAttribute('aria-pressed', 'true')
  })

  it('waits with the busy notice during a stream, and the thread stays', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c1'))
    await screen.findByText('From the past.')
    openStream()
    await user.type(box(), 'Follow-up?{Enter}')
    await user.click(screen.getByTestId('ask-conv-c1'))
    expect(notify.info).toHaveBeenCalledExactlyOnceWith(...BUSY)
    expect(reads('c1')).toBe(1)
    expect(screen.getByText('Follow-up?')).toBeInTheDocument()
  })

  it('closes the sheet: a tap on the highlighted row gets the reader back to their conversation', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByTestId('ask-conv-c1'))
    await screen.findByText('From the past.')
    await user.click(screen.getByTestId('ask-history-open'))
    const dialog = await screen.findByRole('dialog', { name: 'Past questions' })
    await user.click(within(dialog).getByTestId('ask-conv-c1'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(reads('c1')).toBe(2)
  })
})

describe('/ask — what is announced', () => {
  it('says the answer is ready after `done`, and nothing for chunks', async () => {
    const stream = openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Streaming?{Enter}')
    await act(async () => { stream.emit({ type: 'chunk', text: 'So far' }) })
    expect(announced()).toBeEmptyDOMElement()
    await act(async () => { stream.emit(done({ full_text: 'So far, and done.' })); stream.finish() })
    expect(announced()).toHaveTextContent('Answer ready')
    expect(announced()).toHaveClass('sr-only')
    expect(announced()).toHaveAttribute('role', 'status')
  })

  it('clears the line on the next question, so a second answer is spoken too', async () => {
    answerWith([done({ full_text: 'One.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByText('One.')
    expect(announced()).toHaveTextContent('Answer ready')
    openStream()
    await user.type(box(), 'Second?{Enter}')
    expect(announced()).toBeEmptyDOMElement()
  })
})

describe('/ask — the thread follows the newest text', () => {
  /** The thread as if 1000px tall inside a 300px box, `fromEnd` px above its end. */
  function scrollThread(fromEnd: number) {
    const thread = screen.getByTestId('ask-thread')
    Object.defineProperty(thread, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(thread, 'clientHeight', { configurable: true, value: 300 })
    thread.scrollTop = 700 - fromEnd
    fireEvent.scroll(thread)
    return thread
  }

  it.each([
    ['200px up, it stays put', 200, 500],
    ['just past the 64px slack, it stays put', 65, 635],
    ['within 64px, it follows', 64, 1000],
  ])('%s', async (_name, fromEnd, expected) => {
    const stream = openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Streaming?{Enter}')
    const thread = scrollThread(fromEnd)
    await act(async () => { stream.emit({ type: 'chunk', text: 'More' }) })
    expect(thread.scrollTop).toBe(expected)
  })

  it('opens an empty thread at its start: the pin would cut the hero on a small phone', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500)
    await renderAsk()
    expect(screen.getByTestId('ask-thread').scrollTop).toBe(0)
    tall.mockRestore()
  })

  it('New question goes back to the start of the now empty thread', async () => {
    answerWith([done({ full_text: 'One.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByText('One.')
    const thread = scrollThread(0)
    await user.click(screen.getByTestId('ask-new-chat'))
    expect(thread.scrollTop).toBe(0)
  })

  it('sending re-pins a reader who had scrolled up', async () => {
    answerWith([done({ full_text: 'One.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByText('One.')
    const thread = scrollThread(200)
    openStream()
    await user.type(box(), 'Second?{Enter}')
    expect(thread.scrollTop).toBe(1000)
  })

  it('an open that fails comes back to the end of the thread it left', async () => {
    answerWith([done({ full_text: 'One.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByText('One.')
    const thread = scrollThread(200)
    vi.mocked(getAskHistory).mockImplementation(async (p) => {
      if (p?.conversationId) throw new Error('down')
      return { conversations: [CONV] }
    })
    await user.click(screen.getByTestId('ask-conv-c1'))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(thread.scrollTop).toBe(1000))
    expect(screen.getByText('One.')).toBeInTheDocument()
  })

  it('opening a conversation goes to its end, even from a reader who had scrolled up', async () => {
    answerWith([done({ full_text: 'One.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByText('One.')
    const thread = scrollThread(200)
    await user.click(screen.getByTestId('ask-conv-c1'))
    await screen.findByText('From the past.')
    expect(thread.scrollTop).toBe(1000)
  })
})
