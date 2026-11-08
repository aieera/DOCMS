// The Ask page as a whole (QA 2026-11-04): the answer's citations and its "not searched" notice
// (#2), one composer behaviour (#6), the fixed-height chat frame (#7: the route owns its scroll),
// the labelled box (#18) and suggestions built from the reader's own documents (#15).
// The route mounts on a real router, as in -ask.query-param.test.tsx; the layout itself (what
// scrolls) is measured by Playwright journey 62. The rest of the page: -ask.history (the list, and
// opening a conversation), -ask.stream (failures), -ask.live (busy, announcements, pinning), -ask.axe.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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
  getAskHistory: vi.fn(() => Promise.resolve({ conversations: [], messages: [] })),
}))
vi.mock('@/api/workspaces', () => ({ getWorkspaces: vi.fn(() => Promise.resolve([])) }))
vi.mock('@/api/search', () => ({ search: vi.fn() }))

import { getAskHistory, QAStreamError, streamQA } from '@/api/doc-qa'
import { search } from '@/api/search'
import { getWorkspaces } from '@/api/workspaces'
import { cite } from '@/components/ask/__tests__/askFixtures'
import { answerWith, box, done, onTouchScreen, openStream, plain, renderAsk, routeOptions, scope } from './-askPage'

const WORKSPACES = [
  { id: 'ws-1', name: 'Contracts' },
  { id: 'ws-2', name: 'Invoices' },
] as Awaited<ReturnType<typeof getWorkspaces>>

beforeEach(() => {
  vi.mocked(streamQA).mockReset().mockResolvedValue(undefined)
  vi.mocked(getWorkspaces).mockReset().mockResolvedValue(WORKSPACES)
  vi.mocked(getAskHistory).mockReset().mockResolvedValue({ conversations: [], messages: [] })
  vi.mocked(search).mockReset().mockResolvedValue({
    results: [], total_count: 3,
    facets: {
      classification: [{ value: 'invoice', count: 2 }],
      doc_type: [{ value: 'application/pdf', count: 3 }],
    },
  } as never)
})

describe('/ask — the route owns its scroll (#7)', () => {
  it('is a flush route: the shell gives it all of main, and the page scrolls only its thread', () => {
    expect(routeOptions.staticData).toEqual({ flush: true })
  })
})

describe('/ask — composer (#6, #18)', () => {
  it('labels the question box and sends on Enter', async () => {
    answerWith([done({ full_text: 'Three.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'How many PDFs?{Enter}')
    expect(streamQA).toHaveBeenCalledTimes(1)
    expect(vi.mocked(streamQA).mock.calls[0][0].question).toBe('How many PDFs?')
    expect(await screen.findByText('Three.')).toBeInTheDocument()
    expect(box()).toHaveValue('')
  })

  it('labels the scope selector', async () => {
    await renderAsk()
    expect(screen.getByRole('combobox', { name: 'Search in' })).toBe(screen.getByTestId('ask-scope'))
  })
})

describe('/ask — answer (#2)', () => {
  it('shows the "not searched" notice from the done event, and only the cited sources', async () => {
    answerWith([
      { type: 'conversation', conversation_id: 'c1' },
      { type: 'citations', citations: [cite(1, 'd1', 'cover.pdf'), cite(2, 'd2', 'qa-image.png')] },
      { type: 'chunk', text: 'cover.pdf is a PDF [1].' },
      done({
        full_text: 'cover.pdf is a PDF [1].',
        citations: [cite(1, 'd1', 'cover.pdf'), cite(2, 'd2', 'qa-image.png')],
        documents_in_scope: 5,
        not_indexed_count: 2,
      }),
    ])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Which documents are PDFs?{Enter}')
    const answer = await screen.findByTestId('ask-msg-assistant')
    expect(within(answer).getByRole('note')).toHaveTextContent("2 documents weren't searched (no searchable text yet).")
    const sources = within(answer).getByRole('list', { name: 'Sources' })
    expect(within(sources).getAllByRole('listitem')).toHaveLength(1)
    expect(within(sources).queryByText('qa-image.png')).not.toBeInTheDocument()
    expect(within(answer).getByRole('button', { name: 'Source 1: ⁨cover.pdf⁩' })).toBeInTheDocument()
  })

  it('says nothing about unsearched documents when the count is 0 or null', async () => {
    answerWith([done({ full_text: 'All good.', not_indexed_count: null })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anything?{Enter}')
    const answer = await screen.findByTestId('ask-msg-assistant')
    await waitFor(() => expect(answer).toHaveTextContent('All good.'))
    expect(within(answer).queryByRole('note')).not.toBeInTheDocument()
  })
})

describe('/ask — suggestions (#15)', () => {
  it('suggests questions about the kinds of document the reader has, and asks one on click', async () => {
    answerWith([done({ full_text: 'It is 120 EUR.' })])
    const user = userEvent.setup()
    await renderAsk()
    const list = await screen.findByRole('list', { name: 'Suggested questions' })
    await waitFor(() => expect(within(list).getByRole('button', { name: 'What is the amount due on the latest invoice?' })).toBeInTheDocument())
    expect(within(list).getByRole('button', { name: 'Which documents are PDF files?' })).toBeInTheDocument()
    expect(within(list).queryByText(/partner program/)).not.toBeInTheDocument()
    // The facets come from a permission-filtered match-all search, without the global error toast.
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ query: '', facets: ['classification', 'doc_type'] }),
      { suppressErrorToast: true },
    )
    await user.click(within(list).getByRole('button', { name: 'What is the amount due on the latest invoice?' }))
    expect(vi.mocked(streamQA).mock.calls[0][0].question).toBe('What is the amount due on the latest invoice?')
  })

  it('a picked question leaves focus in the composer: the suggestions leave the page', async () => {
    answerWith([done({ full_text: 'It is 120 EUR.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByRole('button', { name: 'What is the amount due on the latest invoice?' }))
    await screen.findByText('It is 120 EUR.')
    expect(box()).toHaveFocus()
  })

  it('on a touch screen a picked question leaves the composer alone: its keyboard would cover the answer', async () => {
    onTouchScreen()
    answerWith([done({ full_text: 'It is 120 EUR.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.click(await screen.findByRole('button', { name: 'What is the amount due on the latest invoice?' }))
    await screen.findByText('It is 120 EUR.')
    expect(box()).not.toHaveFocus()
  })

  it('offers questions that assume nothing when the search fails', async () => {
    vi.mocked(search).mockRejectedValue(new Error('down'))
    await renderAsk()
    const list = await screen.findByRole('list', { name: 'Suggested questions' })
    await waitFor(() => expect(within(list).getByRole('button', { name: 'What documents are available?' })).toBeInTheDocument())
    expect(within(list).getByRole('button', { name: 'Which documents were added most recently?' })).toBeInTheDocument()
  })
})

describe('/ask — scope', () => {
  it('is editable before the first send, then fixed: a follow-up threads with the same scope', async () => {
    answerWith([{ type: 'conversation', conversation_id: 'conv-1' }, done({ full_text: 'First.' })])
    const user = userEvent.setup()
    await renderAsk()
    expect(scope()).toBeEnabled()
    await user.click(scope())
    await user.click(await screen.findByRole('option', { name: 'Invoices' }))
    await user.type(box(), 'One?{Enter}')
    await waitFor(() => expect(scope()).toBeDisabled())
    expect(scope()).toHaveTextContent('Invoices')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('One?')
    expect(screen.getByTestId('ask-composer')).toHaveTextContent('Invoices')

    await user.type(box(), 'Two?{Enter}')
    expect(streamQA).toHaveBeenCalledTimes(2)
    expect(vi.mocked(streamQA).mock.calls[0][0]).toMatchObject({ scope: 'workspace', workspaceId: 'ws-2' })
    expect(vi.mocked(streamQA).mock.calls[0][0].conversationId).toBeUndefined()
    expect(vi.mocked(streamQA).mock.calls[1][0]).toMatchObject({
      question: 'Two?', conversationId: 'conv-1', scope: 'workspace', workspaceId: 'ws-2',
    })
  })

  it('stays locked once a question is on screen, even one refused before a conversation existed', async () => {
    vi.mocked(streamQA).mockRejectedValueOnce(new QAStreamError('x', 429))
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Too fast?{Enter}')
    await screen.findByRole('alert')
    expect(scope()).toBeDisabled()
    await user.click(screen.getByTestId('ask-new-chat'))
    expect(scope()).toBeEnabled()
  })

  it('stays locked after an answer that named no conversation, or a stall with text on screen', async () => {
    answerWith([done({ full_text: 'Answered.' })])
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'One?{Enter}')
    await screen.findByText('Answered.')
    expect(scope()).toBeDisabled()
    await user.click(screen.getByTestId('ask-new-chat'))
    answerWith([{ type: 'chunk', text: 'Half an ans' }])
    await user.type(box(), 'Two?{Enter}')
    await screen.findByRole('alert')
    expect(scope()).toBeDisabled()
  })

  // The handoff journey in -ask.query-param.test.tsx (pinned) waits on this to see a stream has ended.
  it('stays free after a stream that came back with nothing: the server tied the question to no scope', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Anyone?{Enter}')
    await screen.findByRole('alert')
    await waitFor(() => expect(scope()).toBeEnabled())
  })

  it('names the workspace it is searching while an answer is pending', async () => {
    openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.click(scope())
    await user.click(await screen.findByRole('option', { name: 'Contracts' }))
    await user.type(box(), 'Anything?{Enter}')
    const answer = await screen.findByTestId('ask-msg-assistant')
    expect(plain(answer.textContent)).toContain('Searching Contracts…')
    expect(scope()).toBeDisabled()
  })

  it('/ask?workspace= preselects that workspace, sends nothing and leaves the URL clean', async () => {
    const router = await renderAsk('/ask?workspace=ws-1')
    await waitFor(() => expect(scope()).toHaveTextContent('Contracts'))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(streamQA).not.toHaveBeenCalled()
  })
})

describe('/ask — keys (#6)', () => {
  it('Shift+Enter leaves a newline in the box and sends nothing', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'one{Shift>}{Enter}{/Shift}two')
    expect(box()).toHaveValue('one\ntwo')
    expect(streamQA).not.toHaveBeenCalled()
  })

  it('Ctrl+Enter sends', async () => {
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'Sent?')
    await user.keyboard('{Control>}{Enter}{/Control}')
    expect(streamQA).toHaveBeenCalledTimes(1)
    expect(vi.mocked(streamQA).mock.calls[0][0].question).toBe('Sent?')
  })

  it.each([
    ['isComposing', { isComposing: true }],
    ['keyCode 229', { keyCode: 229 }],
  ])('the Enter that commits an input method sends nothing (%s)', async (_name, init) => {
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'こんにちは')
    fireEvent.keyDown(box(), { key: 'Enter', ...init })
    expect(streamQA).not.toHaveBeenCalled()
    expect(box()).toHaveValue('こんにちは')
  })

  it('a second Enter while the first answer streams does not ask again, and keeps the text', async () => {
    openStream()
    const user = userEvent.setup()
    await renderAsk()
    await user.type(box(), 'First?{Enter}')
    await user.type(box(), 'Second?{Enter}')
    expect(streamQA).toHaveBeenCalledTimes(1)
    expect(box()).toHaveValue('Second?')
  })
})
