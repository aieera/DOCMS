// The hero (spec §5.1, §5.5) keeps the shipped name and its questions from the reader's own
// documents (QA #15, PF-3): it only takes the spec's look. The route-level path is -ask.page.
import type { ReactElement } from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

vi.mock('@/api/search', () => ({ search: vi.fn() }))

import { search } from '@/api/search'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { AskEmptyState } from '../AskEmptyState'

const INVOICES_AND_CONTRACTS = {
  results: [],
  total_count: 5,
  facets: {
    classification: [{ value: 'invoice', count: 3 }, { value: 'contract', count: 2 }],
    doc_type: [{ value: 'application/pdf', count: 5 }],
  },
}

const QUESTIONS = [
  'What documents are available?',
  'What is the amount due on the latest invoice?',
  'Summarize the key terms of the latest contract.',
  'Which documents are PDF files?',
]

const withClient = (ui: ReactElement) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
    {ui}
  </QueryClientProvider>
)

const renderHero = (onPick = vi.fn(), disabled = false) =>
  render(withClient(<AskEmptyState onPick={onPick} disabled={disabled} />))

const list = () => screen.getByRole('list', { name: 'Suggested questions' })

beforeEach(() => {
  vi.mocked(search).mockReset().mockResolvedValue(INVOICES_AND_CONTRACTS as never)
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('AskEmptyState', () => {
  it('says what Ask does', async () => {
    renderHero()
    const title = screen.getByRole('heading', { level: 2, name: 'Ask about your documents' })
    // The class holds the Arabic reset: negative tracking breaks the joins of connected script.
    expect(title).toHaveClass('page-title')
    expect(screen.getByText('Answers come from the documents you can see, with links back to the source.')).toBeInTheDocument()
    await within(list()).findAllByRole('button')
  })

  it('offers four questions about the documents the reader has, each picking its own text once', async () => {
    const onPick = vi.fn()
    const user = userEvent.setup()
    renderHero(onPick)
    const buttons = await within(list()).findAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual(QUESTIONS)
    for (const question of QUESTIONS) {
      await user.click(within(list()).getByRole('button', { name: question }))
    }
    expect(onPick.mock.calls).toEqual(QUESTIONS.map((q) => [q]))
  })

  // QA #15: the fixed canvas questions named documents a reader might not have.
  it('never names a kind of document the reader has none of', async () => {
    vi.mocked(search).mockResolvedValue({
      results: [], total_count: 2, facets: { classification: [{ value: 'invoice', count: 2 }], doc_type: [] },
    } as never)
    renderHero()
    await within(list()).findByRole('button', { name: 'What is the amount due on the latest invoice?' })
    expect(within(list()).queryByText(/contract/i)).not.toBeInTheDocument()
    expect(within(list()).getAllByRole('button')).toHaveLength(4)
  })

  it('disables every question while an answer streams', async () => {
    const onPick = vi.fn()
    renderHero(onPick, true)
    const buttons = await within(list()).findAllByRole('button')
    expect(buttons).toHaveLength(4)
    for (const b of buttons) expect(b).toBeDisabled()
  })

  it('holds the list with skeletons while the facets load, and marks it busy', async () => {
    vi.mocked(search).mockReturnValue(new Promise(() => {}) as never)
    renderHero()
    expect(list()).toHaveAttribute('aria-busy', 'true')
    expect(within(list()).getAllByRole('listitem')).toHaveLength(4)
    expect(within(list()).queryByRole('button')).not.toBeInTheDocument()
  })

  it('falls back to questions that assume nothing when the search fails', async () => {
    vi.mocked(search).mockRejectedValue(new Error('down'))
    renderHero()
    await within(list()).findByRole('button', { name: 'What documents are available?' })
    expect(list()).not.toHaveAttribute('aria-busy')
    expect(within(list()).getByRole('button', { name: 'Which documents were added most recently?' })).toBeInTheDocument()
  })

  // jsdom has no layout, so the breakpoint's class is what can be checked here (PF-32).
  it('stacks the questions below 520px', async () => {
    renderHero()
    expect(list()).toHaveClass('grid-cols-1', 'min-[520px]:grid-cols-2')
    await within(list()).findAllByRole('button')
  })

  it('reads in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    renderHero()
    expect(screen.getByRole('heading', { level: 2, name: 'اسأل عن مستنداتك' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'أسئلة مقترحة' })).toBeInTheDocument()
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'أسئلة مقترحة' })).getAllByRole('button')).toHaveLength(4))
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(withClient(<AskEmptyState onPick={vi.fn()} disabled={false} />), mode))
    await within(list()).findAllByRole('button')
    await expectNoAxeViolations(container)
  })
})
