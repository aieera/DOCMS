import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { getClauseVariations, type ClauseVariations } from '@/api/clauses'
import { renderWithProviders } from '@/test/renderWithProviders'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { ClauseUsage } from '../ClauseUsage'
import { makeDoc, makeGroup, makeVariations } from './clauseDetail.fixtures'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { MockLink } = await import('./MockLink')
  return { ...(await importOriginal<typeof import('@tanstack/react-router')>()), Link: MockLink }
})
vi.mock('@/api/clauses', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/clauses')>()),
  getClauseVariations: vi.fn(),
}))

const answer = (v: ClauseVariations) => vi.mocked(getClauseVariations).mockResolvedValue(v)

beforeEach(() => {
  vi.mocked(getClauseVariations).mockReset()
})

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('ClauseUsage — Used in', () => {
  it('links each document to its page in its own workspace', async () => {
    answer(makeVariations(2))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    const link = await screen.findByRole('link', { name: 'Contract 2.pdf' })
    expect(link).toHaveAttribute('href', '/workspaces/ws-2/documents/d-2')
    expect(screen.getByRole('link', { name: 'Contract 1.pdf' })).toHaveAttribute('href', '/workspaces/ws-1/documents/d-1')
    expect(screen.getByRole('heading', { name: 'Used in' })).toBeInTheDocument()
  })

  it('shows the first 5, and "Show 3 more" reveals the rest', async () => {
    const user = userEvent.setup()
    answer(makeVariations(8))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    await screen.findByRole('link', { name: 'Contract 1.pdf' })
    expect(screen.getAllByRole('link')).toHaveLength(5)
    expect(screen.queryByRole('link', { name: 'Contract 6.pdf' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show 3 more' }))
    expect(screen.getAllByRole('link')).toHaveLength(8)
    expect(screen.getByRole('link', { name: 'Contract 8.pdf' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Show .* more/ })).not.toBeInTheDocument()
  })

  it('hands focus to the first document "Show 3 more" reveals: the button that had it is gone', async () => {
    const user = userEvent.setup()
    answer(makeVariations(8))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    await user.click(await screen.findByRole('button', { name: 'Show 3 more' }))
    expect(screen.getByRole('link', { name: 'Contract 6.pdf' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('link', { name: 'Contract 7.pdf' })).toHaveFocus()
  })

  it('offers no "Show more" for five documents or fewer', async () => {
    answer(makeVariations(5))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    await screen.findByRole('link', { name: 'Contract 5.pdf' })
    expect(screen.queryByRole('button', { name: /Show .* more/ })).not.toBeInTheDocument()
  })

  it('says so when no document uses the clause', async () => {
    answer(makeVariations(0))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(await screen.findByText('Not used in any document yet.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('keeps the count when an older service sends no document list', async () => {
    answer({ variations: [], total_documents: 3 })
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(await screen.findByText('Used in 3 documents')).toBeInTheDocument()
    expect(screen.queryByText('Not used in any document yet.')).not.toBeInTheDocument()
  })

  it('reads the call from the service once, quietly (one toast per failure)', async () => {
    answer(makeVariations(1))
    renderWithProviders(<ClauseUsage clauseId="c-9" />)
    await screen.findByRole('link', { name: 'Contract 1.pdf' })
    expect(getClauseVariations).toHaveBeenCalledTimes(1)
    expect(getClauseVariations).toHaveBeenCalledWith('c-9', { suppressErrorToast: true })
  })
})

describe('ClauseUsage — Variations in use', () => {
  const groups = [
    makeGroup({ normalized_hash: 'a', occurrences: 3, min_similarity: 0.834, max_similarity: 0.996, document_ids: ['d-1', 'd-2'] }),
    makeGroup({ normalized_hash: 'b', occurrences: 1, sample_text: 'A different wording.', min_similarity: 0.5, max_similarity: 0.5, document_ids: ['d-2'] }),
  ]

  it('shows each group with its count, rounded similarity range, sample and documents', async () => {
    answer(makeVariations(2, groups))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(await screen.findByRole('heading', { name: 'Variations in use' })).toBeInTheDocument()
    const rows = screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('×'))
    expect(rows).toHaveLength(2)

    const first = rows[0]
    expect(within(first).getByText('3×')).toBeInTheDocument()
    expect(within(first).getByText('83–100%')).toBeInTheDocument()
    expect(within(first).getByText('Each party shall keep information confidential.')).toBeInTheDocument()
    expect(within(first).getByRole('link', { name: 'Contract 1.pdf' })).toHaveAttribute('href', '/workspaces/ws-1/documents/d-1')
    expect(within(first).getByRole('link', { name: 'Contract 2.pdf' })).toBeInTheDocument()

    expect(within(rows[1]).getByText('1×')).toBeInTheDocument()
    expect(within(rows[1]).getByText('50–50%')).toBeInTheDocument()
    expect(within(rows[1]).getAllByRole('link')).toHaveLength(1)
  })

  it('leaves out a document the service no longer lists (deleted)', async () => {
    answer({ ...makeVariations(1, [makeGroup({ document_ids: ['d-1', 'gone'] })]), documents: [makeDoc(1)] })
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    const heading = await screen.findByRole('heading', { name: 'Variations in use' })
    const row = heading.closest('section') as HTMLElement
    expect(within(row).getAllByRole('link')).toHaveLength(1)
  })

  it('has no heading when the query returns no groups', async () => {
    answer(makeVariations(2))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    await screen.findByRole('link', { name: 'Contract 1.pdf' })
    expect(screen.queryByRole('heading', { name: 'Variations in use' })).not.toBeInTheDocument()
  })

  it('keeps Latin digits in Arabic', async () => {
    await act(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    answer(makeVariations(2, groups))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(await screen.findByText('3×')).toBeInTheDocument()
    expect(screen.getByText('83–100%')).toBeInTheDocument()
  })
})

describe('ClauseUsage — states', () => {
  it('shows skeleton lines while loading, and no empty message yet', () => {
    vi.mocked(getClauseVariations).mockReturnValue(new Promise(() => {}))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(screen.getByTestId('clause-usage-loading')).toBeInTheDocument()
    expect(screen.queryByText('Not used in any document yet.')).not.toBeInTheDocument()
  })

  it('says it could not load usage, and Retry asks again', async () => {
    const user = userEvent.setup()
    answer(makeVariations(1))
    vi.mocked(getClauseVariations).mockRejectedValueOnce(new Error('boom'))
    renderWithProviders(<ClauseUsage clauseId="c-1" />)
    expect(await screen.findByText("Couldn't load usage.")).toBeInTheDocument()
    expect(screen.queryByText('Not used in any document yet.')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('link', { name: 'Contract 1.pdf' })).toBeInTheDocument()
    expect(getClauseVariations).toHaveBeenCalledTimes(2)
    expect(screen.queryByText("Couldn't load usage.")).not.toBeInTheDocument()
  })
})

describe('ClauseUsage — axe', () => {
  it.each(AXE_MODES)('has no violations in %s', async (mode) => {
    answer(makeVariations(7, [makeGroup({ document_ids: ['d-1', 'd-2'] })]))
    const { container } = renderWithProviders(inMode(<ClauseUsage clauseId="c-1" />, mode))
    await screen.findAllByRole('link')
    await expectNoAxeViolations(container)
  })
})
