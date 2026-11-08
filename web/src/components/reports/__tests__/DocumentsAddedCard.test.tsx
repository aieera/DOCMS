import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { DocumentsAddedCard } from '../DocumentsAddedCard'
import { monthPoints } from './overviewFixtures'

// May to October 2026: 5 + 6 + 8 + 20 + 4 + 4 = 47 documents, August the busiest month.
const POINTS = monthPoints('2026-10', [5, 6, 8, 20, 4, 4])
const props = { points: POINTS, rangeLabel: 'May – Oct 2026', state: 'ready' as const, onRetry: () => {} }
const NAME = '47 documents added from May 2026 to Oct 2026; busiest month Aug 2026'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('DocumentsAddedCard', () => {
  it('names the card and the months it covers', () => {
    render(<DocumentsAddedCard {...props} />)
    expect(screen.getByRole('heading', { level: 2, name: 'Documents added' })).toBeInTheDocument()
    expect(screen.getByText('Indexed documents per month, May – Oct 2026')).toBeInTheDocument()
  })

  it('shows the period total under "In this period" at the header\'s end', () => {
    render(<DocumentsAddedCard {...props} />)
    const caption = screen.getByText('In this period')
    expect(caption.parentElement).toHaveTextContent('In this period47')
    // The slot is taller than the title line (PF-19): it is not the 20px default.
    expect(caption.closest('header')?.querySelector('.h-5')).toBeNull()
  })

  it('draws the chart 220px tall, with the totals and the busiest month in its text alternative', () => {
    render(<DocumentsAddedCard {...props} />)
    const chart = screen.getByRole('img', { name: NAME })
    expect(chart).toHaveStyle({ height: '220px' })
  })

  it('reads one document in the singular', () => {
    render(<DocumentsAddedCard {...props} points={monthPoints('2026-10', [0, 0, 0, 1, 0, 0])} />)
    expect(screen.getByRole('img', { name: '1 document added from May 2026 to Oct 2026; busiest month Aug 2026' })).toBeInTheDocument()
  })

  it('keeps a year on both ends of a range across a year boundary', () => {
    render(<DocumentsAddedCard {...props} points={monthPoints('2026-02', [1, 2, 3, 4, 5, 0])} />)
    expect(screen.getByRole('img', { name: '15 documents added from Sep 2025 to Feb 2026; busiest month Jan 2026' })).toBeInTheDocument()
  })

  it('carries the numbers in a table for assistive technology', () => {
    render(<DocumentsAddedCard {...props} />)
    const table = screen.getByRole('table', { name: 'Documents added per month' })
    expect(within(table).getAllByRole('row')).toHaveLength(1 + POINTS.length)
    expect(within(table).getByRole('columnheader', { name: 'Month' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'Documents' })).toBeInTheDocument()
  })

  it('says nothing was added, with no chart and no total, when the period holds no documents', () => {
    render(<DocumentsAddedCard {...props} points={monthPoints('2026-10', [0, 0, 0, 0, 0, 0])} />)
    expect(screen.getByText('No documents were added in this period.')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('In this period')).toBeNull()
  })

  it('reads an empty series the same way, without a range to name', () => {
    render(<DocumentsAddedCard {...props} points={[]} rangeLabel="" />)
    expect(screen.getByText('No documents were added in this period.')).toBeInTheDocument()
    expect(screen.queryByText(/Indexed documents per month/)).toBeNull()
  })

  it('says there are too many documents to chart, not that none were added, when the facets are stripped', () => {
    render(<DocumentsAddedCard {...props} state="unavailable" points={[]} rangeLabel="" />)
    expect(screen.getByText('Too many documents to chart')).toBeInTheDocument()
    expect(screen.queryByText('No documents were added in this period.')).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('In this period')).toBeNull()
  })

  it('offers Retry when the facets failed, and shows no figure or chart', async () => {
    const onRetry = vi.fn()
    render(<DocumentsAddedCard {...props} state="error" onRetry={onRetry} />)
    expect(screen.getByText("Couldn't load this.")).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('In this period')).toBeNull()
    expect(screen.queryByText(/Indexed documents per month/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('is busy while loading, with no chart, no total and no subtitle', () => {
    render(<DocumentsAddedCard {...props} state="loading" points={[]} rangeLabel="" />)
    expect(screen.getByRole('region', { name: 'Documents added' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('In this period')).toBeNull()
  })

  it('is not busy once it has settled', () => {
    render(<DocumentsAddedCard {...props} />)
    expect(screen.getByRole('region', { name: 'Documents added' })).toHaveAttribute('aria-busy', 'false')
  })

  it('does not show the total of a series that is still on screen while the facets reload or fail', () => {
    const { rerender } = render(<DocumentsAddedCard {...props} />)
    expect(screen.getByText('47')).toBeInTheDocument()
    rerender(<DocumentsAddedCard {...props} state="error" />)
    expect(screen.queryByText('47')).toBeNull()
  })

  it('reads in Arabic with Latin digits', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(<DocumentsAddedCard {...props} points={monthPoints('2026-10', [5, 6, 8, 20, 4, 1234])} rangeLabel="مايو – أكتوبر 2026" />)
    expect(screen.getByText('المستندات المفهرسة شهريًا، مايو – أكتوبر 2026')).toBeInTheDocument()
    expect(screen.getByText('في هذه الفترة').parentElement).toHaveTextContent('1,277')
    const chart = screen.getByRole('img')
    expect(chart.getAttribute('aria-label')).toMatch(/1,277/)
    expect(chart.getAttribute('aria-label')).not.toMatch(/[٠-٩]/)
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(inMode(<DocumentsAddedCard {...props} />, mode))
    await expectNoAxeViolations(container)
  })
})
