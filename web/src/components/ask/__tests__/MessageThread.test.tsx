import { createRef, type ComponentProps, type ReactElement } from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

vi.mock('@/api/search', () => ({ search: vi.fn() }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: (props: LinkStubProps) => LinkStub(props),
}))

import { search } from '@/api/search'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { MessageThread } from '../MessageThread'
import type { UIMessage } from '../types'
import { cite, LinkStub, type LinkStubProps } from './askFixtures'

const TURNS: UIMessage[] = [
  { id: 'u1', role: 'user', content: 'When does the agreement renew?' },
  { id: 'a1', role: 'assistant', content: 'It renews in March [1].', citations: [cite(1, 'd1', 'Vendor.pdf', { page: 3 })] },
  { id: 'u2', role: 'user', content: 'And the fee?' },
  { id: 'a2', role: 'assistant', content: '', error: 'server', question: 'And the fee?' },
  { id: 'u3', role: 'user', content: 'Try once more' },
  { id: 'a3', role: 'assistant', content: '', pending: true },
]

const withClient = (ui: ReactElement) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    {ui}
  </QueryClientProvider>
)

const thread = (o: Partial<ComponentProps<typeof MessageThread>> = {}) => (
  <MessageThread
    messages={[]}
    loading={false}
    onPick={vi.fn()}
    pickDisabled={false}
    scopeName={null}
    onRetry={vi.fn()}
    threadRef={createRef<HTMLDivElement>()}
    {...o}
  />
)

const log = () => screen.getByRole('log', { name: 'Conversation' })

beforeEach(() => {
  vi.mocked(search).mockReset().mockResolvedValue({ results: [], total_count: 0, facets: {} } as never)
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('MessageThread', () => {
  it('is a named log the keyboard can reach and scroll', () => {
    render(withClient(thread({ messages: TURNS })))
    expect(log()).toHaveAttribute('tabindex', '0')
    expect(log()).toBe(screen.getByTestId('ask-thread'))
  })

  it('hands its scroll box to the page, which pins it to the newest turn', () => {
    const threadRef = createRef<HTMLDivElement>()
    const onScroll = vi.fn()
    render(withClient(thread({ messages: TURNS, threadRef, onScroll })))
    expect(threadRef.current).toBe(log())
    fireEvent.scroll(log())
    expect(onScroll).toHaveBeenCalledTimes(1)
  })

  it('shows the hero when there is nothing yet, and passes on what it picks', async () => {
    const onPick = vi.fn()
    const user = userEvent.setup()
    render(withClient(thread({ onPick })))
    expect(within(log()).getByRole('heading', { name: 'Ask about your documents' })).toBeInTheDocument()
    await user.click(await within(log()).findByRole('button', { name: 'What documents are available?' }))
    expect(onPick).toHaveBeenCalledExactlyOnceWith('What documents are available?')
  })

  it('disables the hero while an answer streams', async () => {
    render(withClient(thread({ pickDisabled: true })))
    expect(await within(log()).findByRole('button', { name: 'What documents are available?' })).toBeDisabled()
  })

  it('shows three skeleton turns while a conversation loads, and is busy', () => {
    render(withClient(thread({ loading: true })))
    expect(log()).toHaveAttribute('aria-busy', 'true')
    expect(within(log()).getAllByTestId('ask-skeleton-turn')).toHaveLength(3)
    expect(within(log()).queryByRole('heading')).not.toBeInTheDocument()
  })

  it('is not busy once the conversation is there', () => {
    render(withClient(thread({ messages: TURNS })))
    expect(log()).not.toHaveAttribute('aria-busy')
    expect(within(log()).queryByTestId('ask-skeleton-turn')).not.toBeInTheDocument()
  })

  it('renders the messages in order', () => {
    render(withClient(thread({ messages: TURNS })))
    const turns = within(log()).getAllByTestId(/^ask-msg-/)
    expect(turns.map((el) => el.dataset.testid)).toEqual([
      'ask-msg-user', 'ask-msg-assistant', 'ask-msg-user', 'ask-msg-assistant', 'ask-msg-user', 'ask-msg-assistant',
    ])
    expect(turns[0]).toHaveTextContent('When does the agreement renew?')
    expect(turns[2]).toHaveTextContent('And the fee?')
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('names the scope on a pending turn and in the finished turn\'s line', () => {
    render(withClient(thread({ messages: TURNS, scopeName: 'Engineering' })))
    const clean = (el: HTMLElement) => el.textContent?.replace(/[⁨⁩]/g, '')
    expect(clean(within(log()).getByRole('status'))).toBe('Searching Engineering…')
    expect(clean(log())).toContain('From 1 document in Engineering')
  })

  it('passes Try again the failed turn\'s question', async () => {
    const onRetry = vi.fn()
    const user = userEvent.setup()
    render(withClient(thread({ messages: TURNS, onRetry })))
    await user.click(within(log()).getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledExactlyOnceWith('And the fee?')
  })

  describe('Try again', () => {
    const failed = (id: string, question: string): UIMessage =>
      ({ id, role: 'assistant', content: '', error: 'server', question })
    const asked = (id: string): UIMessage => ({ id, role: 'user', content: 'A question' })
    const answered: UIMessage = { id: 'ok', role: 'assistant', content: 'Answered.' }

    it('stays on the newest failed turn only', async () => {
      const onRetry = vi.fn()
      const user = userEvent.setup()
      render(withClient(thread({
        messages: [asked('u1'), failed('a1', 'First'), asked('u2'), failed('a2', 'Second')], onRetry,
      })))
      await user.click(within(log()).getByRole('button', { name: 'Try again' }))
      expect(onRetry).toHaveBeenCalledExactlyOnceWith('Second')
    })

    it('leaves a failed turn once a later one was answered: that would re-ask an answered question', () => {
      render(withClient(thread({ messages: [asked('u1'), failed('a1', 'First'), asked('u2'), answered] })))
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      expect(within(log()).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    })
  })

  // jsdom cannot evaluate a media query or lay anything out; journey 62 measures 640×360 and 427×240.
  it('keeps a reading height below the shell breakpoint, so main scrolls rather than the thread collapse', () => {
    render(withClient(thread()))
    expect(log()).toHaveClass('min-h-[max(40dvh,11rem)]', 'shell:min-h-0')
    expect(log()).not.toHaveClass('min-h-0')
  })

  it('names the log in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(withClient(thread({ messages: TURNS })))
    expect(screen.getByRole('log', { name: 'المحادثة' })).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s: user, pending, finished with chips, and error turns', async (mode) => {
    const { container } = render(inMode(withClient(thread({ messages: TURNS })), mode))
    expect(within(log()).getByRole('list', { name: 'Sources' })).toBeInTheDocument()
    expect(within(log()).getByRole('alert')).toBeInTheDocument()
    expect(within(log()).getByRole('status')).toBeInTheDocument()
    await expectNoAxeViolations(container)
  })
})
