// The question box (Task 11 restyle): a three-row textarea with an Ask button under the answers,
// Enter to send, citations that jump, history and a new conversation. The stream is mocked; what is
// asserted is what the user sees and what the box hands the stream.
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/doc-qa', () => ({ getQAHistory: vi.fn(), streamQA: vi.fn() }))
vi.mock('@/api/ai-disclosure', () => ({ getAIDisclosure: vi.fn() }))

import { getQAHistory, streamQA, type Citation, type QAStreamEvent } from '@/api/doc-qa'
import { getAIDisclosure } from '@/api/ai-disclosure'
import { DocQAChat } from '@/components/intelligence/DocQAChat'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'

const CITATION: Citation = {
  chunk_index: 0,
  text: 'The term is five years.',
  page: 4,
  similarity_score: 0.9,
  document_id: 'doc-1',
  version_id: 'ver-1',
}

/** A stream that answers with `events`, one after the other. */
function answers(...events: QAStreamEvent[]) {
  vi.mocked(streamQA).mockImplementation(async ({ onEvent }) => {
    for (const evt of events) onEvent(evt)
  })
}

const DONE = (over: Partial<Extract<QAStreamEvent, { type: 'done' }>> = {}): QAStreamEvent => ({
  type: 'done',
  full_text: 'The term is five years.',
  citations: [CITATION],
  model: 'm',
  input_tokens: 10,
  output_tokens: 5,
  cost_usd: 0,
  elapsed_ms: 1200,
  ...over,
})

const box = () => screen.getByRole('textbox', { name: 'Your question' }) as HTMLTextAreaElement

beforeEach(() => {
  // jsdom has no Element.scrollTo, which the answers list calls to follow the newest message.
  Element.prototype.scrollTo = vi.fn()
  vi.mocked(streamQA).mockReset()
  vi.mocked(getQAHistory).mockReset()
  vi.mocked(getQAHistory).mockResolvedValue({ conversations: [] } as never)
  vi.mocked(getAIDisclosure).mockResolvedValue({
    air_gapped: false,
    automatic_llm_allowed: true,
    default: { provider: 'openai', model: 'openai/gpt-4o', external: true },
    translation: { enabled: true, provider: 'openai', model: 'openai/gpt-4o', external: true },
    ner_llm: { enabled: false, provider: 'anthropic', model: 'claude-haiku-4-5', external: true },
  })
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<DocQAChat> the question box', () => {
  it('titles itself and offers a three-row box with the example question', () => {
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Ask about this document' })).toBeInTheDocument()
    expect(box()).toHaveAttribute('rows', '3')
    expect(box()).toHaveAttribute('placeholder', 'e.g. Summarize the first chapter')
    expect(screen.getByText('Ask a question to start. Answers cite the document.')).toBeInTheDocument()
  })

  it('says where the question goes, by the Ask button', async () => {
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(await screen.findByTestId('ai-data-notice')).toHaveTextContent(
      'Your question and excerpts from this document are sent to OpenAI (gpt-4o) to answer.')
  })

  it('keeps Ask off until there is a question', async () => {
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled()
    await user.type(box(), '   ')
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled()
    await user.type(box(), 'What is the term?')
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled()
  })

  it('follows the page direction while empty and the text direction once typed in (PF-22)', async () => {
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(box()).not.toHaveAttribute('dir')
    await user.type(box(), 'ما مدة العقد؟')
    expect(box()).toHaveAttribute('dir', 'auto')
  })

  it('sends the question with Ask, clears the box and shows the answer above it', async () => {
    answers({ type: 'conversation', conversation_id: 'c1' }, { type: 'chunk', text: 'The term' }, DONE())
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)

    await user.type(box(), 'What is the term?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))

    expect(streamQA).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'doc-1', question: 'What is the term?' }))
    expect(box()).toHaveValue('')
    const answer = await screen.findByText('The term is five years.', { selector: 'p' })
    expect(screen.getByText('What is the term?')).toBeInTheDocument()
    // The answers sit above the question box.
    expect(answer.compareDocumentPosition(box()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // C-M-11: a screen-reader user hears the answer arrive; the list is a log named after the section,
  // there before the first question so its first addition is announced too.
  it('keeps the answers in a log named after the section, announced as they arrive', async () => {
    answers({ type: 'conversation', conversation_id: 'c1' }, { type: 'chunk', text: 'The term' }, DONE())
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    const log = screen.getByRole('log', { name: 'Ask about this document' })
    expect(log).toHaveTextContent('Ask a question to start. Answers cite the document.')

    await user.type(box(), 'What is the term?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await within(log).findByText('The term is five years.', { selector: 'p' })).toBeInTheDocument()
    expect(log).not.toHaveAttribute('aria-busy')
  })

  it('sends on Enter and keeps Shift+Enter for a new line', async () => {
    answers(DONE())
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)

    await user.type(box(), 'line one{Shift>}{Enter}{/Shift}line two')
    expect(streamQA).not.toHaveBeenCalled()
    expect(box()).toHaveValue('line one\nline two')
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(streamQA).toHaveBeenCalledWith(expect.objectContaining({ question: 'line one\nline two' })))
  })

  it('asks a suggested question straight away', async () => {
    answers(DONE())
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.click(screen.getByRole('button', { name: 'What are the key findings?' }))
    expect(streamQA).toHaveBeenCalledWith(expect.objectContaining({ question: 'What are the key findings?' }))
  })

  it('lifts a citation click to the caller', async () => {
    answers(DONE())
    const onJump = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" onJumpToCitation={onJump} />)

    await user.type(box(), 'term?')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    await user.click(await screen.findByTitle('The term is five years.'))
    expect(onJump).toHaveBeenCalledWith(CITATION)
  })

  // QA #2 (fix/qa-b2): the done event counts the documents in scope with no searchable text.
  it('says the document was not searched when it has no searchable text yet, and only then', async () => {
    answers(DONE({ full_text: "I couldn't find this in your documents.", citations: [], not_indexed_count: 1 }))
    const user = userEvent.setup()
    const first = renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'term?{Enter}')
    expect(await screen.findByRole('note')).toHaveTextContent("This document wasn't searched: it has no searchable text yet.")
    first.unmount()

    answers(DONE({ full_text: 'Five years.', not_indexed_count: 0 }))
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'term?{Enter}')
    expect(await screen.findByText('Five years.')).toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('says so when the answer is cut off, and when the request fails', async () => {
    answers({ type: 'chunk', text: 'Partial answer' }, { type: 'error', message: 'quota' })
    const user = userEvent.setup()
    const first = renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'q1')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByText(/The answer was cut off \(quota\)\. Try asking again\./)).toBeInTheDocument()
    expect(screen.getByText('Partial answer')).toBeInTheDocument()
    first.unmount()

    vi.mocked(streamQA).mockRejectedValue(new Error('qa stream failed: 500'))
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'q2')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(await screen.findByText('Error: qa stream failed: 500')).toBeInTheDocument()
  })

  it('stops an answer that is still coming', async () => {
    let signal: AbortSignal | undefined
    vi.mocked(streamQA).mockImplementation(({ signal: s }) => {
      signal = s
      return new Promise<void>(() => {})
    })
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'q')
    await user.click(screen.getByRole('button', { name: 'Ask' }))

    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    expect(signal?.aborted).toBe(true)
  })
})

describe('<DocQAChat> leaving the tab', () => {
  it('stops the answer that is still coming when the chat unmounts, and sets nothing afterwards', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    let signal: AbortSignal | undefined
    let emit: ((evt: QAStreamEvent) => void) | undefined
    let fail: ((e: unknown) => void) | undefined
    vi.mocked(streamQA).mockImplementation(({ signal: s, onEvent }) => {
      signal = s
      emit = onEvent
      return new Promise<void>((_, reject) => {
        fail = reject
      })
    })
    const user = userEvent.setup()
    const { unmount, client } = renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'q')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    expect(signal?.aborted).toBe(false)
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    unmount()
    expect(signal?.aborted).toBe(true)

    // What was already in flight lands on nothing: no event is applied, the abort is not shown as an error.
    emit?.({ type: 'chunk', text: 'late' })
    fail?.(new DOMException('aborted', 'AbortError'))
    await waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(screen.queryByText(/late|Error/)).not.toBeInTheDocument()
    expect(quiet).not.toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('does not abort anything when there is no answer on the way', () => {
    const { unmount } = renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(() => unmount()).not.toThrow()
    expect(streamQA).not.toHaveBeenCalled()
  })
})

describe('<DocQAChat> what an answer cost', () => {
  it('says the tokens and the time in the page language, numbers in Latin digits', async () => {
    answers(DONE({ model: 'gpt-x', input_tokens: 1234, output_tokens: 56, elapsed_ms: 1250, cost_usd: 0 }))
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(box(), 'q')
    await user.click(screen.getByRole('button', { name: 'Ask' }))

    const tokens = await screen.findByText('1,234 → 56 tok')
    expect(tokens).toHaveAttribute('title', '1,234 input + 56 output')
    expect(screen.getByText('gpt-x')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByText('1.3s')).toBeInTheDocument()
  })

  it('speaks Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    answers(DONE({ input_tokens: 10, output_tokens: 5, elapsed_ms: 1200 }))
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    await user.type(screen.getByRole('textbox', { name: 'سؤالك' }), 'س')
    await user.click(screen.getByRole('button', { name: 'اسأل' }))

    expect(await screen.findByText('10 ← 5 رمز')).toBeInTheDocument()
    expect(screen.getByText('1.2 ث')).toBeInTheDocument()
    expect(screen.queryByText(/tok$/)).not.toBeInTheDocument()
  })
})

describe('<DocQAChat> history', () => {
  it('lists earlier conversations on request and loads one', async () => {
    vi.mocked(getQAHistory).mockImplementation(async (_doc, conversationId) =>
      conversationId
        ? ({ messages: [{ role: 'user', content: 'Earlier question', citations: [] }, { role: 'assistant', content: 'Earlier answer', citations: [] }] } as never)
        : ({ conversations: [{ id: 'c1', title: 'Term of the contract', updated_at: '2026-01-05T09:00:00Z' }] } as never),
    )
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)

    await user.click(screen.getByRole('button', { name: 'History' }))
    expect(await screen.findByText('Previous conversations')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /Term of the contract/ }))
    expect(await screen.findByText('Earlier answer')).toBeInTheDocument()
    expect(screen.queryByText('Previous conversations')).not.toBeInTheDocument()
  })

  it('says there is no history yet, and starts afresh with New', async () => {
    answers(DONE())
    const user = userEvent.setup()
    renderWithProviders(<DocQAChat documentId="doc-1" />)

    await user.click(screen.getByRole('button', { name: 'History' }))
    expect(await screen.findByText('No history yet.')).toBeInTheDocument()

    await user.type(box(), 'q')
    await user.click(screen.getByRole('button', { name: 'Ask' }))
    await screen.findByText('The term is five years.', { selector: 'p' })
    await user.click(screen.getByRole('button', { name: 'New' }))
    expect(screen.queryByText('The term is five years.', { selector: 'p' })).not.toBeInTheDocument()
    expect(screen.getByText('Ask a question to start. Answers cite the document.')).toBeInTheDocument()
  })
})

describe('<DocQAChat> in Arabic and accessibility', () => {
  it('speaks Arabic', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderWithProviders(<DocQAChat documentId="doc-1" />)
    expect(screen.getByRole('heading', { level: 2, name: 'اسأل عن هذا المستند' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'سؤالك' })).toHaveAttribute('placeholder', 'مثال: لخّص الفصل الأول')
    expect(screen.getByRole('button', { name: 'اسأل' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument()
  })

  it('has no axe violations in light, dark and RTL', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const r = renderWithProviders(inMode(<DocQAChat documentId="doc-1" />, mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
