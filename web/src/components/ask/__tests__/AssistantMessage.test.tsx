// The answer's states: searching, streaming, finished, failed. What it cites is in
// AssistantMessage.sources.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import type { UIMessage } from '../types'
import { answer, cite, LinkStub, turn, type LinkStubProps } from './askFixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: (props: LinkStubProps) => LinkStub(props),
}))

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

const sources = () => screen.getByRole('list', { name: 'Sources' })
const noIsolates = (s: string | null | undefined) => s?.replace(/[\u2068\u2069]/g, '')

describe('AssistantMessage — what a wait says', () => {
  const pending: UIMessage = { id: 'p', role: 'assistant', content: '', pending: true }
  const waitFor = (seconds: number) => act(() => { vi.advanceTimersByTime(seconds * 1000) })

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('says the models are being readied, and why that can take a while', () => {
    render(turn({ ...pending, stage: 'preparing' }))
    expect(screen.getByRole('status')).toHaveTextContent(/Getting the search models ready/)
    expect(screen.getByRole('status')).toHaveTextContent(/take a minute/)
  })

  it('names where it is searching at the searching stage', () => {
    render(turn({ ...pending, stage: 'searching' }, { scopeName: 'Engineering' }))
    expect(noIsolates(screen.getByRole('status').textContent)).toBe('Searching Engineering…')
  })

  it('says it is writing once it has its sources', () => {
    render(turn({ ...pending, stage: 'writing' }))
    expect(screen.getByRole('status')).toHaveTextContent('Writing the answer…')
  })

  it('stays quiet through an ordinary wait', () => {
    render(turn(pending))
    waitFor(7)
    expect(screen.queryByTestId('ask-still-working')).not.toBeInTheDocument()
  })

  it('says it is still working on a long wait, and shows the time moving', () => {
    render(turn(pending))
    waitFor(9)
    const line = screen.getByTestId('ask-still-working')
    expect(line).toHaveTextContent('Still working on it.')
    expect(line).toHaveTextContent('9s')
    waitFor(56)
    expect(screen.getByTestId('ask-still-working')).toHaveTextContent('65s')
  })

  it('announces that once: the counting seconds are hidden from assistive tech', () => {
    render(turn(pending))
    waitFor(9)
    const status = screen.getByRole('status')
    const line = within(status).getByTestId('ask-still-working')
    const seconds = within(line).getByText('9s')
    expect(seconds).toHaveAttribute('aria-hidden', 'true')
    expect(line).toHaveTextContent('Still working on it.')
  })

  it('keeps counting through a change of stage', () => {
    const { rerender } = render(turn({ ...pending, stage: 'searching' }))
    waitFor(9)
    rerender(turn({ ...pending, stage: 'writing' }))
    waitFor(1)
    expect(screen.getByTestId('ask-still-working')).toHaveTextContent('10s')
  })

  it('goes when the first text arrives', () => {
    const { rerender } = render(turn(pending))
    waitFor(9)
    rerender(turn({ ...pending, content: 'The answer' }))
    expect(screen.queryByTestId('ask-still-working')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('stops the clock when it leaves', () => {
    const clear = vi.spyOn(globalThis, 'clearInterval')
    const { unmount } = render(turn(pending))
    unmount()
    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { rerender } = render(turn({ ...pending, stage: 'preparing' }))
    expect(screen.getByRole('status')).toHaveTextContent(arCommon.ask.stage_preparing)
    rerender(turn({ ...pending, stage: 'writing' }))
    expect(screen.getByRole('status')).toHaveTextContent(arCommon.ask.stage_writing)
    waitFor(9)
    expect(screen.getByTestId('ask-still-working')).toHaveTextContent(arCommon.ask.still_working)
  })

  it('has no axe violations on a long wait in light, dark and RTL', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    for (const mode of AXE_MODES) {
      const r = render(inMode(turn({ ...pending, stage: 'preparing' }), mode))
      waitFor(9)
      expect(screen.getByTestId('ask-still-working')).toBeInTheDocument()
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})

describe('AssistantMessage — pending and streaming', () => {
  const pending: UIMessage = { id: 'p', role: 'assistant', content: '', pending: true }

  it('says where it is searching, with three placeholder lines, until the first text', () => {
    render(turn(pending))
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Searching all your workspaces…')
    const lines = [...status.querySelectorAll('.animate-pulse')]
    expect(lines.map((l) => l.className.match(/w-\[\d+%\]/)?.[0])).toEqual(['w-[92%]', 'w-[84%]', 'w-[56%]'])
    for (const line of lines) expect(line).toHaveClass('motion-reduce:animate-none')
    expect(screen.queryByRole('button', { name: 'Copy answer' })).not.toBeInTheDocument()
  })

  it('names the workspace it is searching, isolated in the sentence', () => {
    render(turn(pending, { scopeName: 'Engineering' }))
    expect(screen.getByRole('status').textContent).toBe('Searching ⁨Engineering⁩…')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { rerender } = render(turn(pending))
    expect(screen.getByRole('status')).toHaveTextContent('جارٍ البحث في كل مساحات عملك…')
    rerender(turn(pending, { scopeName: 'الهندسة' }))
    expect(noIsolates(screen.getByRole('status').textContent)).toBe('جارٍ البحث في الهندسة…')
  })

  it('grows the text in place, busy only while the text grows', () => {
    const { rerender } = render(turn(pending))
    const root = screen.getByTestId('ask-msg-assistant')
    // Assistive tech may ignore what changes inside a busy element, and "Searching…" is there to be read.
    expect(root).not.toHaveAttribute('aria-busy')

    rerender(turn({ ...pending, content: 'The term is **two** years' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByText('two').tagName).toBe('STRONG')
    expect(root).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('button', { name: 'Copy answer' })).not.toBeInTheDocument()

    rerender(turn({ ...pending, content: 'The term is **two** years.', pending: false }))
    expect(root).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('button', { name: 'Copy answer' })).toBeInTheDocument()
  })

  // PF-11, a deliberate difference from spec §5.5: QA #2 keeps only what the text cites, so a
  // citations event that beats the text shows nothing rather than sources the answer may drop.
  it('shows no chips before the text cites them, then only the ones it cites', () => {
    const citations = [cite(1, 'd1', 'Vendor.pdf'), cite(2, 'd2', 'Annex.pdf')]
    const { rerender } = render(turn({ ...pending, citations }))
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument()

    rerender(turn({ ...pending, citations, content: 'It renews in March.' }))
    expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument()

    rerender(turn({ ...pending, citations, content: 'It renews in March [2].' }))
    expect(within(sources()).getAllByRole('listitem')).toHaveLength(1)
    expect(within(sources()).getByText('Annex.pdf')).toBeInTheDocument()
  })

  it('follows the done swap: the service renumbers, and the text and citations agree', () => {
    const streamed = [cite(1, 'd1', 'Vendor.pdf'), cite(3, 'd3', 'Annex.pdf')]
    const { rerender } = render(turn({ ...pending, citations: streamed, content: 'See [3].' }))
    expect(screen.getByRole('button', { name: /^Source 3:/ })).toBeInTheDocument()

    rerender(turn({ ...pending, pending: false, citations: [cite(1, 'd3', 'Annex.pdf')], content: 'See [1].' }))
    expect(screen.queryByRole('button', { name: /^Source 3:/ })).not.toBeInTheDocument()
    expect(noIsolates(screen.getByRole('button', { name: /^Source 1:/ }).getAttribute('aria-label'))).toBe('Source 1: Annex.pdf')
    expect(within(sources()).getAllByRole('listitem')).toHaveLength(1)
  })

  it('still shows citations from before markers existed, which cannot be matched to the text', () => {
    const legacy = cite(1, 'd1', 'Vendor.pdf', { marker: undefined })
    render(turn({ ...pending, citations: [legacy] }))
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(within(sources()).getByText('Vendor.pdf')).toBeInTheDocument()
  })
})

describe('AssistantMessage — finished', () => {
  it('shows the actions, and says where the cited documents came from', () => {
    const { rerender } = render(turn(answer()))
    expect(screen.getByRole('button', { name: 'Copy answer' })).toBeInTheDocument()
    expect(noIsolates(screen.getByTestId('ask-msg-assistant').textContent)).toContain('From 2 documents in All workspaces')
    rerender(turn(answer(), { scopeName: 'Engineering' }))
    expect(noIsolates(screen.getByTestId('ask-msg-assistant').textContent)).toContain('From 2 documents in Engineering')
  })

  // isolate('') is '', so a blank name would end the sentence on "in ".
  it('never leaves the sentence without a scope', () => {
    render(turn(answer(), { scopeName: '' }))
    expect(noIsolates(screen.getByTestId('ask-msg-assistant').textContent)).toContain('From 2 documents in All workspaces')
  })

  it('offers nothing to copy for a turn with no text', () => {
    render(turn({ id: 'e', role: 'assistant', content: '' }))
    expect(screen.queryByRole('button', { name: 'Copy answer' })).not.toBeInTheDocument()
  })

  it('lets an answer in another script align by its own script', () => {
    render(turn(answer({ content: 'مدة العقد سنتان.' })))
    expect(screen.getByText('مدة العقد سنتان.').closest('[dir]')).toHaveAttribute('dir', 'auto')
  })
})

describe('AssistantMessage — the look of the Markdown', () => {
  // Bidi and wrapping cannot be seen in jsdom (PF-32): these classes are the behaviour.
  const prose = () => {
    render(turn(answer({ content: 'مدة العقد سنتان.' })))
    return screen.getByText('مدة العقد سنتان.').closest('.prose')
  }

  it('keeps code left to right inside an answer in Arabic', () => {
    expect(prose()).toHaveClass(
      'prose-pre:[direction:ltr]', 'prose-code:[direction:ltr]', 'prose-code:[unicode-bidi:isolate]',
    )
  })

  it('shows no literal backticks around inline code', () => {
    expect(prose()).toHaveClass('prose-code:before:content-none', 'prose-code:after:content-none')
  })

  it('breaks a long URL or id instead of scrolling the thread sideways', () => {
    expect(prose()).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('wraps a long line of code instead of scrolling it (a scroll box a keyboard cannot reach)', () => {
    expect(prose()).toHaveClass('prose-pre:whitespace-pre-wrap')
  })

  // `anywhere` would let a table squeeze its columns down to single letters; journey 62 measures it.
  it('keeps the words of a table whole, in columns wide enough for a date', () => {
    expect(prose()).toHaveClass(
      'prose-th:[overflow-wrap:normal]', 'prose-td:[overflow-wrap:break-word]',
      'prose-th:min-w-[6rem]', 'prose-td:min-w-[6rem]',
    )
  })

  it('puts a table in a scroll box the keyboard can reach, with a name, and its [n] still work', () => {
    render(turn(answer({ content: '| Term | Notice |\n|---|---|\n| One year | 60 days [1] |' })))
    const box = screen.getByRole('group', { name: 'Table in the answer' })
    expect(box).toHaveAttribute('tabindex', '0')
    expect(box).toHaveClass('overflow-x-auto')
    expect(within(box).getByRole('table')).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: /^Source 1:/ })).toBeInTheDocument()
  })
})

describe('AssistantMessage — failed', () => {
  const failed = answer({
    content: 'The partial text [1]', error: 'server', question: 'When does it renew?',
  })

  it('keeps any partial text, with the error after it and no actions', () => {
    render(turn(failed))
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Ask is unavailable right now. Try again in a moment.')
    const text = screen.getByText(/The partial text/)
    expect(text.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy answer' })).not.toBeInTheDocument()
  })

  it('stands alone when no text arrived, and is not searching', () => {
    const lost: UIMessage = { id: 'e', role: 'assistant', content: '', error: 'network', question: 'q' }
    const { rerender } = render(turn(lost))
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach the server. Check your connection and try again.")
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    // An error ends the search even on a turn still marked pending.
    rerender(turn({ ...lost, pending: true }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('is not busy once it has failed, even if the turn is still marked pending, so the alert can be read', () => {
    render(turn({ ...failed, pending: true }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByTestId('ask-msg-assistant')).not.toHaveAttribute('aria-busy')
  })

  it('asks the same question again, once, on Try again', async () => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    render(turn(failed, { onRetry }))
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledExactlyOnceWith('When does it renew?')
  })

  it('passes on how long the server asked to wait', () => {
    render(turn(answer({ content: '', error: 'rate_limited', waitSeconds: 30, question: 'q' })))
    expect(screen.getByRole('alert')).toHaveTextContent("You're asking faster than we can answer. Try again in 30 seconds.")
  })

  it('offers no Try again without a question to ask, or where trying again cannot help', () => {
    const { rerender } = render(turn(answer({ content: '', error: 'server' })))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    rerender(turn(answer({ content: '', error: 'server', question: 'q' }), { onRetry: undefined }))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    rerender(turn(answer({ content: '', error: 'forbidden', question: 'q' })))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})

describe('AssistantMessage — axe', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(turn(answer({ notSearched: 3 })), mode))
    await expectNoAxeViolations(container)
  })
})
