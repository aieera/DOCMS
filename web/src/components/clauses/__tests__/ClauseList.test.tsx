import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import type { Clause } from '@/api/clauses'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { ClauseList } from '../ClauseList'
import { GOVERNING, THREE, plain, row, rows, setup } from './clauseListHarness'
import { clause } from './filterFixtures'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('<ClauseList> rows', () => {
  it('is a list named "Clause list" with a row per clause, in the order given', () => {
    setup()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(rows().map((b) => b.textContent)).toEqual(['Governing law', 'Indemnification — mutual', 'Confidentiality'])
  })

  it('shows the title (dir="auto", truncated) and the status badge', () => {
    setup()
    const title = row('Governing law')
    expect(title).toHaveAttribute('dir', 'auto')
    expect(title).toHaveClass('truncate')
    const item = title.closest('li') as HTMLElement
    expect(within(item).getByTestId('status-badge')).toHaveAttribute('data-state', 'approved')
    expect(within(item).getByTestId('status-badge')).toHaveTextContent('Approved')
    expect(within(row('Indemnification — mutual').closest('li') as HTMLElement).getByTestId('status-badge')).toHaveAttribute(
      'data-state',
      'draft',
    )
  })

  it('shows a two-line excerpt of the body, dir="auto"', () => {
    setup()
    const excerpt = screen.getByText('This agreement is governed by the laws of the State of California.')
    expect(excerpt).toHaveClass('line-clamp-2')
    expect(excerpt).toHaveAttribute('dir', 'auto')
  })

  it('shows "{jurisdiction} · v{version}", or "No jurisdiction" when it has none', () => {
    setup()
    const metaOf = (name: string) => plain(within(row(name).closest('li') as HTMLElement).getByTestId('clause-row-meta').textContent)
    expect(metaOf('Governing law')).toBe('US-CA · v3')
    expect(metaOf('Indemnification — mutual')).toBe('No jurisdiction · v1')
    expect(metaOf('Confidentiality')).toBe('EU · v2')
  })

  it('reads a missing jurisdiction (null from the service) as none', () => {
    setup({ items: [{ ...GOVERNING, jurisdiction: null } as unknown as Clause] })
    expect(plain(screen.getByTestId('clause-row-meta').textContent)).toBe('No jurisdiction · v3')
  })

  it('describes each row by its status and meta, so a screen reader hears more than the title', () => {
    setup()
    // The meta is isolated (U+2068/9) around its values, so the pattern allows for them.
    expect(row('Governing law')).toHaveAccessibleDescription(/Approved.*US-CA.* · v.*3/)
  })

  it('marks the selected row aria-current="true" and no other', () => {
    setup({ selectedId: 'c-2' })
    expect(row('Indemnification — mutual')).toHaveAttribute('aria-current', 'true')
    expect(row('Governing law')).not.toHaveAttribute('aria-current')
    expect(row('Confidentiality')).not.toHaveAttribute('aria-current')
    expect((row('Indemnification — mutual').closest('li') as HTMLElement)).toHaveClass('bg-selected')
  })

  it('the row button covers the whole row, so a press anywhere on it selects', () => {
    setup()
    expect(row('Governing law')).toHaveClass('after:absolute', 'after:inset-0')
    expect(row('Governing law').closest('li')).toHaveClass('relative')
  })

  it('selects on a click', async () => {
    const { onSelect } = setup()
    await userEvent.click(row('Confidentiality'))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('c-3')
  })
})

describe('<ClauseList> states', () => {
  it('shows six skeleton rows and is busy while loading', () => {
    setup({ isLoading: true, items: [] })
    const list = screen.getByRole('list', { name: 'Clause list' })
    expect(list).toHaveAttribute('aria-busy', 'true')
    expect(screen.getAllByTestId('clause-row-skeleton')).toHaveLength(6)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the error with Retry, and Retry calls onRetry', async () => {
    const { onRetry } = setup({ isError: true, items: [] })
    expect(screen.getByText("Couldn't load the clause library")).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('an empty library invites the first clause, with a primary "New clause"', async () => {
    const { onCreate } = setup({ items: [], emptyKind: 'library' })
    expect(screen.getByRole('heading', { name: 'No clauses yet' })).toBeInTheDocument()
    expect(screen.getByText('Add the wording your team reuses.')).toBeInTheDocument()
    const create = screen.getByRole('button', { name: 'New clause' })
    expect(create).not.toHaveClass('border')
    await userEvent.click(create)
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument()
  })

  it('no matches offers "Clear filters" (outline), not a new clause', async () => {
    const { onClearFilters } = setup({ items: [], emptyKind: 'filtered' })
    expect(screen.getByRole('heading', { name: 'No clauses match' })).toBeInTheDocument()
    expect(screen.getByText('Try other words, or pick another filter.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New clause' })).not.toBeInTheDocument()
    const clear = screen.getByRole('button', { name: 'Clear filters' })
    expect(clear).toHaveClass('border')
    await userEvent.click(clear)
    expect(onClearFilters).toHaveBeenCalledTimes(1)
  })

  it('in a capped library it says what the check covered, not that no clause matches', async () => {
    const { onClearFilters } = setup({ items: [], emptyKind: 'capped' })
    expect(screen.getByRole('heading', { name: 'No match in the clauses checked' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'No clauses match' })).not.toBeInTheDocument()
    expect(screen.getByText(/an older clause may still match/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(onClearFilters).toHaveBeenCalledTimes(1)
  })

  it('shows rows, not an empty state, when there are items', () => {
    setup()
    expect(screen.queryByTestId('clause-list-empty')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })
})

describe('<ClauseList> in Arabic', () => {
  it('reads in Arabic, with the title in its own direction', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    setup({ items: [clause({ id: 'a-1', name: 'القانون الواجب التطبيق', jurisdiction: '', version: 2 })] })
    expect(screen.getByRole('list', { name: 'قائمة البنود' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'القانون الواجب التطبيق' })).toHaveAttribute('dir', 'auto')
    expect(plain(screen.getByTestId('clause-row-meta').textContent)).toBe('بلا اختصاص قضائي · الإصدار 2')
  })
})

describe('<ClauseList> axe', () => {
  it.each(AXE_MODES)('has no violations in %s: rows, loading, error, empty', async (mode) => {
    const { container } = render(
      inMode(
        <>
          <ClauseList
            items={THREE}
            selectedId="c-2"
            onSelect={vi.fn()}
            isLoading={false}
            isError={false}
            onRetry={vi.fn()}
            emptyKind="library"
            onClearFilters={vi.fn()}
            onCreate={vi.fn()}
          />
          <ClauseList items={[]} onSelect={vi.fn()} isLoading onRetry={vi.fn()} isError={false} emptyKind="library" onClearFilters={vi.fn()} onCreate={vi.fn()} />
          <ClauseList items={[]} onSelect={vi.fn()} isLoading={false} isError onRetry={vi.fn()} emptyKind="library" onClearFilters={vi.fn()} onCreate={vi.fn()} />
          <ClauseList items={[]} onSelect={vi.fn()} isLoading={false} isError={false} onRetry={vi.fn()} emptyKind="filtered" onClearFilters={vi.fn()} onCreate={vi.fn()} />
        </>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
