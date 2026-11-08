import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { TagSuggestionsPanel } from '@/components/intelligence/TagSuggestionsPanel'
import { listTagSuggestions, reviewTagSuggestions } from '@/api/intelligence'
import { notify } from '@/lib/notify'
import { inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { axeInModes } from '@/components/explorer/__tests__/harness'

vi.mock('@/api/intelligence', () => ({
  listTagSuggestions: vi.fn(),
  reviewTagSuggestions: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

// A tag or category in an aria-label sits in a bidi isolate; a name is read without the marks.
const marks = /[⁦-⁩]/g
const named = (label: string) => ({ name: (n: string) => n.replace(marks, '') === label })

const sug = (id: string, tag: string, confidence = 0.9, status = 'pending') => ({
  id, tag_name: tag, confidence, status, source: 'ner' as const,
})

const manyPending = [
  sug('1', 'party_name:acme'),
  sug('2', 'party_name:raabyt'),
  sug('3', 'party_name:artiflex'),
  sug('4', 'name:mouse'),
  sug('5', 'name:keyboard'),
  sug('6', 'jurisdiction:dubai'),
  sug('7', 'effective_date:2026-08-15'),
]

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <TagSuggestionsPanel documentId="doc-1" />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(listTagSuggestions).mockClear()
  vi.mocked(reviewTagSuggestions).mockClear()
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: manyPending } as never)
  vi.mocked(reviewTagSuggestions).mockResolvedValue({ accepted_count: 0, rejected_count: 0 } as never)
})

describe('<TagSuggestionsPanel>', () => {
  it('fetches the list with the client\'s own error toast on: the full panel does not hide a failed fetch', async () => {
    renderPanel()
    await screen.findByText('party_name')
    expect(listTagSuggestions).toHaveBeenCalledWith('doc-1', undefined)
  })

  it('groups pending suggestions by category with counts, collapsed when long', async () => {
    renderPanel()
    expect(await screen.findByText('party_name')).toBeInTheDocument()
    expect(screen.getByText('(3)')).toBeInTheDocument()
    expect(screen.getByText('name')).toBeInTheDocument()
    expect(screen.getByText('jurisdiction')).toBeInTheDocument()
    // collapsed: individual rows hidden until the group is expanded
    expect(screen.queryByText('party_name:acme')).not.toBeInTheDocument()
  })

  it('isolates the category in the group toggle\'s label, so an Arabic category cannot reorder it', async () => {
    renderPanel()
    const toggle = await screen.findByRole('button', named('party_name (3)'))
    expect(toggle.getAttribute('aria-label')).toBe('\u2068party_name\u2069 (3)')
  })

  it('expanding a group reveals its rows', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(await screen.findByRole('button', named('party_name (3)')))
    expect(screen.getByText('party_name:acme')).toBeInTheDocument()
    expect(screen.getByText('party_name:raabyt')).toBeInTheDocument()
    expect(screen.queryByText('name:mouse')).not.toBeInTheDocument()
  })

  it('group dismiss rejects exactly that group', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('party_name')
    await user.click(screen.getByRole('button', named('Dismiss all name suggestions')))
    expect(reviewTagSuggestions).toHaveBeenCalledWith(
      'doc-1',
      [
        { suggestion_id: '4', action: 'reject' },
        { suggestion_id: '5', action: 'reject' },
      ],
      { suppressErrorToast: true },
    )
  })

  it('shows few suggestions expanded without group chrome collapse', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({
      suggestions: [sug('1', 'party_name:acme'), sug('6', 'jurisdiction:dubai')],
    } as never)
    renderPanel()
    // small sets render rows directly visible
    expect(await screen.findByText('party_name:acme')).toBeInTheDocument()
    expect(screen.getByText('jurisdiction:dubai')).toBeInTheDocument()
  })
})

describe('<TagSuggestionsPanel> strings and review results', () => {
  it('reads its fixed text from the catalogue', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({
      suggestions: [sug('1', 'party:acme', 0.95), sug('2', 'party:globex', 0.5), sug('a', 'auto:one', 0.99, 'auto_applied')],
    } as never)
    renderPanel()
    expect(await screen.findByText('Suggested tags')).toBeInTheDocument()
    expect(screen.getByText('(2 pending)')).toBeInTheDocument()
    expect(screen.getByText('Auto-applied')).toBeInTheDocument()
    expect(screen.getByText('99% · NER')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept all high-confidence' })).toHaveAttribute(
      'title',
      'Accept every suggestion at or above 90% confidence',
    )
    expect(screen.getByRole('button', { name: 'Dismiss all' })).toBeInTheDocument()
    expect(screen.getByRole('button', named('Reject party:acme'))).toBeInTheDocument()
    expect(document.querySelector('[title="Confidence 95%"]')).not.toBeNull()
  })

  it('says why Accept all high-confidence is off when nothing clears the bar', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [sug('1', 'party:acme', 0.6)] } as never)
    renderPanel()
    const button = await screen.findByRole('button', { name: 'Accept all high-confidence' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('title', 'No suggestion is at or above 90% confidence yet — review them individually.')
  })

  it('names a group action with its category, isolated', async () => {
    renderPanel()
    const accept = await screen.findByRole('button', named('Accept all name suggestions'))
    expect(accept.getAttribute('title')).toBe('Accept all \u2068name\u2069')
    expect(screen.getByText('(2)', { selector: 'span' })).toBeInTheDocument()
  })

  it('isolates a tag name in the row\'s title, as in its buttons\' names', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [sug('1', 'party:acme', 0.95)] } as never)
    renderPanel()
    const name = await screen.findByText('party:acme', { selector: 'span[title]' })
    expect(name.getAttribute('title')).toBe('\u2068party:acme\u2069')
  })

  it('shows a loading line in words from the catalogue', () => {
    vi.mocked(listTagSuggestions).mockReturnValue(new Promise(() => {}) as never)
    renderPanel()
    expect(screen.getByText('Loading tag suggestions…')).toBeInTheDocument()
  })

  describe('after a review', () => {
    const accepted = (accepted_count: number, rejected_count: number) =>
      vi.mocked(reviewTagSuggestions).mockResolvedValue({ accepted_count, rejected_count } as never)

    it.each([
      [2, 0, 'Accepted 2'],
      [1, 0, 'Accepted 1'],
      [0, 3, 'Rejected 3'],
      [2, 1, 'Accepted 2 · Rejected 1'],
      [0, 0, 'Reviewed'],
    ])('%s accepted, %s rejected -> "%s", through notify', async (acc, rej, message) => {
      accepted(acc, rej)
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: 'Dismiss all' }))
      await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
      expect(notify.success).toHaveBeenCalledWith(message)
      expect(notify.error).not.toHaveBeenCalled()
    })

    it('reads counts the gateway sends as strings', async () => {
      vi.mocked(reviewTagSuggestions).mockResolvedValue({ accepted_count: '2', rejected_count: '0' } as never)
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: 'Dismiss all' }))
      await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Accepted 2'))
    })

    it('reports a failed review once, as Review failed', async () => {
      vi.mocked(reviewTagSuggestions).mockRejectedValue(new Error('boom'))
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: 'Dismiss all' }))
      await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
      expect(notify.error).toHaveBeenCalledWith('Review failed')
      expect(notify.success).not.toHaveBeenCalled()
      // The client's own generic toast is off, so the one failure raises the one toast above.
      expect(reviewTagSuggestions).toHaveBeenCalledWith('doc-1', expect.any(Array), { suppressErrorToast: true })
    })
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    afterEach(async () => {
      await i18n.changeLanguage('en')
    })

    it('speaks every panel string from the catalogue', async () => {
      vi.mocked(listTagSuggestions).mockResolvedValue({
        suggestions: [sug('1', 'party:acme', 0.95), sug('2', 'party:globex', 0.5), sug('a', 'auto:one', 0.99, 'auto_applied')],
      } as never)
      renderPanel()
      const pane = arCommon.explorer.pane
      expect(await screen.findByText(pane.panel_title)).toBeInTheDocument()
      expect(screen.getByText(pane.panel_pending_other.replace('{{count, number}}', '2'))).toBeInTheDocument()
      expect(screen.getByText(pane.auto_applied)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: pane.accept_high })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: pane.dismiss_all })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: (n) => n.replace(marks, '') === 'قبول party:acme' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: (n) => n.replace(marks, '') === 'رفض party:acme' })).toBeInTheDocument()
    })

    it('reports a failed review in Arabic', async () => {
      vi.mocked(reviewTagSuggestions).mockRejectedValue(new Error('boom'))
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: arCommon.explorer.pane.dismiss_all }))
      await waitFor(() => expect(notify.error).toHaveBeenCalledWith(arCommon.explorer.pane.review_failed))
    })

    it('says nothing was changed in Arabic too', async () => {
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: arCommon.explorer.pane.dismiss_all }))
      await waitFor(() => expect(notify.success).toHaveBeenCalledWith(arCommon.explorer.pane.review_done))
    })

    it.each([
      [1, 0, arCommon.explorer.pane.review_accepted_one],
      [2, 0, arCommon.explorer.pane.review_accepted_two],
      [3, 0, arCommon.explorer.pane.review_accepted_few.replace('{{count, number}}', '3')],
      [11, 0, arCommon.explorer.pane.review_accepted_many.replace('{{count, number}}', '11')],
      [0, 1, arCommon.explorer.pane.review_rejected_one],
      [3, 2, `${arCommon.explorer.pane.review_accepted_few.replace('{{count, number}}', '3')} · ${arCommon.explorer.pane.review_rejected_two}`],
    ])('names %s accepted and %s rejected with the right plural form', async (acc, rej, message) => {
      vi.mocked(reviewTagSuggestions).mockResolvedValue({ accepted_count: acc, rejected_count: rej } as never)
      const user = userEvent.setup()
      renderPanel()
      await user.click(await screen.findByRole('button', { name: arCommon.explorer.pane.dismiss_all }))
      await waitFor(() => expect(notify.success).toHaveBeenCalledWith(message))
    })
  })
})

describe('<TagSuggestionsPanel readOnly> (a document under legal hold)', () => {
  const renderReadOnly = (variant?: 'panel' | 'callout') => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={qc}>
        <TagSuggestionsPanel documentId="doc-1" variant={variant} readOnly />
      </QueryClientProvider>,
    )
  }

  it.each([undefined, 'panel', 'callout'] as const)('%s renders nothing: no Accept, no Dismiss, no review control', async (variant) => {
    const { container } = renderReadOnly(variant)
    await new Promise((r) => setTimeout(r, 30))
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('does not even ask for the suggestions', async () => {
    renderReadOnly('callout')
    await new Promise((r) => setTimeout(r, 30))
    expect(listTagSuggestions).not.toHaveBeenCalled()
    expect(reviewTagSuggestions).not.toHaveBeenCalled()
  })

  it('hides a panel that was already showing, even with its suggestions still cached', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ui = (readOnly: boolean) => (
      <QueryClientProvider client={qc}>
        <TagSuggestionsPanel documentId="doc-1" variant="callout" readOnly={readOnly} />
      </QueryClientProvider>
    )
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [sug('s1', 'party:acme')] } as never)
    const { rerender, container } = render(ui(false))
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument()
    // The document goes on hold while its suggestions are in the cache.
    rerender(ui(true))
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
  })

  it('offers Accept again once the hold is lifted', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const ui = (readOnly: boolean) => (
      <QueryClientProvider client={qc}>
        <TagSuggestionsPanel documentId="doc-1" variant="callout" readOnly={readOnly} />
      </QueryClientProvider>
    )
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [sug('s1', 'party:acme')] } as never)
    const { rerender } = render(ui(true))
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    rerender(ui(false))
    expect(await screen.findByRole('button', { name: 'Accept' })).toBeInTheDocument()
  })
})

// ── variant="callout" ──

const calloutPending = [
  sug('s1', 'party:acme', 0.95),
  sug('s2', 'party:globex', 0.8),
  sug('s3', 'jurisdiction:dubai', 0.7),
]

function renderCallout(documentId = 'doc-1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const utils = render(
    <QueryClientProvider client={qc}>
      <TagSuggestionsPanel documentId={documentId} variant="callout" />
    </QueryClientProvider>,
  )
  return { qc, ...utils }
}

describe('<TagSuggestionsPanel variant="callout">', () => {
  beforeEach(() => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: calloutPending } as never)
  })

  it('offers the highest-confidence pending tag, with the basis line', async () => {
    renderCallout()
    const title = await screen.findByText(/Suggested tag:/)
    expect(title).toHaveTextContent('Suggested tag: party:acme')
    expect(within(title).getByText('party:acme').tagName).toBe('BDI')
    expect(screen.getByText("Based on this document's content")).toBeInTheDocument()
  })

  it('fetches the list with the client\'s own error toast off: the callout shows nothing for a list it cannot fetch', async () => {
    renderCallout()
    await screen.findByText(/Suggested tag:/)
    expect(listTagSuggestions).toHaveBeenCalledWith('doc-1', { suppressErrorToast: true })
  })

  it('picks the best by confidence wherever it sits in the list', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({
      suggestions: [sug('s3', 'low', 0.7), sug('s1', 'best', 0.97), sug('s2', 'mid', 0.8)],
    } as never)
    const user = userEvent.setup()
    renderCallout()
    expect(await screen.findByText(/Suggested tag:/)).toHaveTextContent('Suggested tag: best')
    await user.click(screen.getByRole('button', { name: 'Accept' }))
    expect(reviewTagSuggestions).toHaveBeenCalledWith('doc-1', [{ suggestion_id: 's1', action: 'accept' }], { suppressErrorToast: true })
  })

  it('has the callout look: 10px radius, border, muted tint, padding 12, gap 10', async () => {
    renderCallout()
    await screen.findByText(/Suggested tag:/)
    expect(screen.getByTestId('tag-suggestion-callout')).toHaveClass(
      'rounded-[10px]', 'border', 'bg-muted/55', 'p-3', 'gap-2.5',
    )
    expect(screen.getByText("Based on this document's content")).toHaveClass('mt-0.5', 'mb-2.5', 'text-xs', 'text-muted-foreground')
  })

  it('Accept posts accept for that suggestion', async () => {
    const user = userEvent.setup()
    renderCallout()
    await user.click(await screen.findByRole('button', { name: 'Accept' }))
    expect(reviewTagSuggestions).toHaveBeenCalledTimes(1)
    expect(reviewTagSuggestions).toHaveBeenCalledWith('doc-1', [{ suggestion_id: 's1', action: 'accept' }], { suppressErrorToast: true })
  })

  it('Dismiss posts reject for that suggestion', async () => {
    const user = userEvent.setup()
    renderCallout()
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(reviewTagSuggestions).toHaveBeenCalledWith('doc-1', [{ suggestion_id: 's1', action: 'reject' }], { suppressErrorToast: true })
  })

  it('names the other pending suggestions as a link that opens the full panel and closes it again', async () => {
    const user = userEvent.setup()
    renderCallout()
    const more = await screen.findByRole('button', { name: '2 more suggestions' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    // Closed, only the best is shown.
    expect(screen.queryByRole('button', named('Accept party:globex'))).not.toBeInTheDocument()

    await user.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Suggested tags')).toBeInTheDocument()
    expect(screen.getByRole('button', named('Accept party:globex'))).toBeInTheDocument()
    expect(screen.getByRole('button', named('Accept jurisdiction:dubai'))).toBeInTheDocument()

    await user.click(more)
    expect(screen.queryByText('Suggested tags')).not.toBeInTheDocument()
  })

  it('shows the grouped rows when many are pending', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: manyPending } as never)
    const user = userEvent.setup()
    renderCallout()
    await user.click(await screen.findByRole('button', { name: '6 more suggestions' }))
    expect(screen.getByRole('button', named('party_name (3)'))).toBeInTheDocument()
  })

  it('has no link when it is the only suggestion', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [sug('s1', 'party:acme')] } as never)
    renderCallout()
    await screen.findByText(/Suggested tag:/)
    expect(screen.queryByRole('button', { name: /more suggestion/ })).not.toBeInTheDocument()
  })

  it('renders nothing with no pending suggestion', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({ suggestions: [] } as never)
    const { container } = renderCallout()
    await vi.waitFor(() => expect(listTagSuggestions).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when the only rows are already applied or rejected', async () => {
    vi.mocked(listTagSuggestions).mockResolvedValue({
      suggestions: [sug('a', 'auto:one', 0.99, 'auto_applied'), sug('b', 'no:thanks', 0.5, 'rejected')],
    } as never)
    const { container } = renderCallout()
    await vi.waitFor(() => expect(listTagSuggestions).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing while loading', () => {
    vi.mocked(listTagSuggestions).mockReturnValue(new Promise(() => {}) as never)
    const { container } = renderCallout()
    expect(container).toBeEmptyDOMElement()
  })

  it('does not poll, and treats its answer as fresh for a minute', async () => {
    const { qc } = renderCallout()
    await screen.findByText(/Suggested tag:/)
    const options = qc.getQueryCache().find({ queryKey: ['tag-suggestions', 'doc-1'] })!.observers[0].options
    const interval = options.refetchInterval as (q: unknown) => number | false
    // Even with nothing yet, where the panel would poll every 15s.
    expect(interval({ state: { data: [] } })).toBe(false)
    expect(interval({ state: { data: undefined } })).toBe(false)
    expect(options.staleTime).toBe(60_000)
  })

  it('leaves the panel variant polling while it has nothing', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={qc}><TagSuggestionsPanel documentId="doc-1" /></QueryClientProvider>)
    await screen.findByText('party:acme')
    const options = qc.getQueryCache().find({ queryKey: ['tag-suggestions', 'doc-1'] })!.observers[0].options
    const interval = options.refetchInterval as (q: unknown) => number | false
    expect(interval({ state: { data: [] } })).toBe(15_000)
    expect(interval({ state: { data: [1] } })).toBe(false)
  })

  it('has no axe violations in light, dark and rtl, closed and open', async () => {
    const user = userEvent.setup()
    await axeInModes(async (mode) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const utils = render(inMode(<QueryClientProvider client={qc}><TagSuggestionsPanel documentId="doc-1" variant="callout" /></QueryClientProvider>, mode))
      await utils.findByText(/Suggested tag:/)
      await user.click(utils.getByRole('button', { name: '2 more suggestions' }))
      return utils
    })
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
    })
    afterEach(async () => {
      await i18n.changeLanguage('en')
    })

    it('speaks the explorer.pane strings from the catalogue', async () => {
      renderCallout()
      expect(await screen.findByRole('button', { name: arCommon.explorer.pane.accept })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: arCommon.explorer.pane.dismiss })).toBeInTheDocument()
      expect(screen.getByText(arCommon.explorer.pane.suggested_basis)).toBeInTheDocument()
    })
  })
})
