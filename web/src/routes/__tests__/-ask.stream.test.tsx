// An answer on the Ask page that does not arrive whole: what a failure says, Try again, and what a
// stream that just stops does. On a real router, as in -ask.page.test.tsx.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'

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

import { getAskHistory, QAStreamError, streamQA } from '@/api/doc-qa'
import { notify } from '@/lib/notify'
import { announced, answerWith, box, done, onTouchScreen, openStream, renderAsk } from './-askPage'

const sent = () => vi.mocked(streamQA).mock.calls.map(([p]) => p.question)
const turn = () => screen.getByTestId('ask-msg-assistant')

beforeEach(() => {
  vi.mocked(notify.info).mockClear()
  vi.mocked(notify.error).mockClear()
  vi.mocked(streamQA).mockReset().mockResolvedValue(undefined)
  vi.mocked(getAskHistory).mockReset().mockResolvedValue({ conversations: [] })
})

describe('/ask — what a wait shows', () => {
  it('follows the stages the service reports, then gives way to the answer', async () => {
    const stream = openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'What is the total?{Enter}')
    const status = () => within(turn()).getByRole('status')

    // Before a byte has come back: the page has already said something.
    expect(status()).toHaveTextContent('Searching all your workspaces…')

    act(() => stream.emit({ type: 'status', stage: 'preparing' }))
    expect(status()).toHaveTextContent(/Getting the search models ready/)

    act(() => stream.emit({ type: 'status', stage: 'searching' }))
    expect(status()).toHaveTextContent('Searching all your workspaces…')

    act(() => stream.emit({ type: 'citations', citations: [] }))
    act(() => stream.emit({ type: 'status', stage: 'writing' }))
    expect(status()).toHaveTextContent('Writing the answer…')

    act(() => stream.emit({ type: 'chunk', text: 'AED 31.50' }))
    expect(within(turn()).queryByRole('status')).not.toBeInTheDocument()
    expect(turn()).toHaveTextContent('AED 31.50')

    await act(async () => {
      stream.emit(done({ full_text: 'AED 31.50' }))
      stream.finish()
    })
    await waitFor(() => expect(announced()).toHaveTextContent('Answer ready'))
  })

  it('a service that sends no stages still answers', async () => {
    answerWith([{ type: 'chunk', text: 'Hello' }, done({ full_text: 'Hello' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Hi{Enter}')
    await waitFor(() => expect(turn()).toHaveTextContent('Hello'))
  })
})

describe('/ask — an answer that fails', () => {
  const noToast = () => {
    expect(notify.error).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  }
  const toastError = vi.spyOn(toast, 'error')
  beforeEach(() => { toastError.mockClear() })

  it('a 429 with Retry-After says how long, once, and keeps the question', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 429, { retryAfterSeconds: 7 }))
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Too fast?{Enter}')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("You're asking faster than we can answer. Try again in 7 seconds.")
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByTestId('ask-msg-user')).toHaveTextContent('Too fast?')
    noToast()
  })

  it('a 429 without seconds says to wait a moment', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 429))
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Too fast?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent("You're asking faster than we can answer. Wait a moment and try again.")
    noToast()
  })

  it.each([
    ['a server failure', new QAStreamError('x', 503), 'Ask is unavailable right now. Try again in a moment.'],
    ['a dropped connection', new TypeError('fetch failed'), "Can't reach the server. Check your connection and try again."],
    ['the idle watchdog', new QAStreamError('x', 0, { kind: 'stalled' }), 'The answer stopped arriving and was closed. Try again.'],
  ])('%s has its own line, and never the thrown text', async (_name, error, line) => {
    vi.mocked(streamQA).mockRejectedValueOnce(error)
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent(line)
    noToast()
  })

  it('an SSE error keeps the partial text, words the failure itself and hides the server text', async () => {
    answerWith([{ type: 'chunk', text: 'Partial ' }, { type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent("The answer couldn't be generated. Try again.")
    expect(turn()).toHaveTextContent('Partial')
    expect(document.body.textContent).not.toContain('boom')
    noToast()
  })

  it('Try again asks the same question as a new turn; the failed turn stays', async () => {
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Again?{Enter}')
    await screen.findByRole('alert')
    answerWith([done({ full_text: 'Now it works.' })])
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Now it works.')).toBeInTheDocument()
    expect(sent()).toEqual(['Again?', 'Again?'])
    expect(screen.getAllByTestId('ask-msg-user')).toHaveLength(2)
    expect(screen.getAllByTestId('ask-msg-assistant')).toHaveLength(2)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('Try again moves focus to the composer: the button leaves once the question is answered', async () => {
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Again?{Enter}')
    await screen.findByRole('alert')
    answerWith([done({ full_text: 'Now it works.' })])
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Now it works.')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(box()).toHaveFocus()
  })

  it('on a touch screen Try again leaves the composer alone: its keyboard would cover the answer', async () => {
    onTouchScreen()
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Again?{Enter}')
    await screen.findByRole('alert')
    answerWith([done({ full_text: 'Now it works.' })])
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Now it works.')
    expect(box()).not.toHaveFocus()
  })

  it('a turn that failed is left alone once a later question was answered', async () => {
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await screen.findByRole('alert')
    answerWith([done({ full_text: 'Second answered.' })])
    await user.type(box(), 'Second?{Enter}')
    await screen.findByText('Second answered.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('Try again leaves a question being written in the composer alone', async () => {
    answerWith([{ type: 'error', message: 'boom' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Again?{Enter}')
    await screen.findByRole('alert')
    await user.type(box(), 'A new thought')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(streamQA).toHaveBeenCalledTimes(2))
    expect(box()).toHaveValue('A new thought')
  })

  it('offers no Try again where it cannot help', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 403))
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent("You don't have access to that workspace.")
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('a failure after `done` leaves the finished answer alone', async () => {
    vi.mocked(streamQA).mockImplementationOnce(async ({ onEvent }) => {
      onEvent(done({ full_text: 'Finished.' }))
      throw new TypeError('connection reset')
    })
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByText('Finished.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('/ask — a session that has ended', () => {
  /** Past the `finally` of the send: the read it starts is what lets the client leave for /login. */
  const settled = () => act(async () => { await new Promise((r) => { setTimeout(r) }) })

  it('reads nothing after a 401, so the row and the question stay on screen', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 401))
    const user = userEvent.setup()
    await renderAsk()
    await waitFor(() => expect(getAskHistory).toHaveBeenCalledTimes(1))
    await user.type(box(), 'Still signed in?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session has ended. Sign in again to keep asking.')
    await settled()
    expect(getAskHistory).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('ask-msg-user')).toHaveTextContent('Still signed in?')
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('any other failure still refreshes the list', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 503))
    const user = userEvent.setup()
    await renderAsk()
    await waitFor(() => expect(getAskHistory).toHaveBeenCalledTimes(1))
    await user.type(box(), 'Anything?{Enter}')
    await screen.findByRole('alert')
    await waitFor(() => expect(getAskHistory).toHaveBeenCalledTimes(2))
  })
})

describe('/ask — a stream that ends with no `done` or `error`', () => {
  it('settles a turn that had no text: no skeleton left, and the reader can try again', async () => {
    answerWith([{ type: 'conversation', conversation_id: 'c1' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('The answer stopped arriving and was closed. Try again.')
    expect(within(turn()).queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('settles a turn that had text: the text stays, no longer busy, with the error after it', async () => {
    answerWith([{ type: 'chunk', text: 'Half an ans' }])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('The answer stopped arriving and was closed. Try again.')
    expect(turn()).toHaveTextContent('Half an ans')
    expect(turn()).not.toHaveAttribute('aria-busy')
  })

  it('reads a `done` with no text at all as a failure, not as an empty answer', async () => {
    answerWith([done({ full_text: '' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent("The answer couldn't be generated. Try again.")
    expect(announced()).toBeEmptyDOMElement()
  })
})
