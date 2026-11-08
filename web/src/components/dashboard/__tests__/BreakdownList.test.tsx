import { describe, it, expect, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { BreakdownList } from '../BreakdownBars'
import type { Slice } from '../metrics'

const SLICES: Slice[] = [
  { key: 'pdf', label: 'PDF', value: 30, share: 0.75 },
  { key: 'docx', label: 'Word', value: 10, share: 0.25 },
  { key: 'tiny', label: 'Tiny', value: 1, share: 0.004 },
]

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('BreakdownList', () => {
  it('renders one item per slice with its name and its count and share', () => {
    render(<BreakdownList slices={SLICES} />)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(within(items[0]).getByText('PDF')).toBeInTheDocument()
    expect(within(items[0]).getByText('30')).toBeInTheDocument()
    // The visible figure is the numerals; the sentence for assistive tech is the sr-only copy.
    expect(items[0]).toHaveTextContent('75%')
    expect(items[0]).toHaveTextContent('30 documents, 75%')
    expect(within(items[1]).getByText('Word')).toBeInTheDocument()
  })

  it('draws a bar per slice as wide as its share, with a 2% floor', () => {
    const { container } = render(<BreakdownList slices={SLICES} />)
    const bars = [...container.querySelectorAll<HTMLElement>('li .dash-grow')]
    expect(bars.map((b) => b.style.width)).toEqual(['75%', '25%', '2%'])
  })

  it('draws the bar in the primary colour and staggers each one', () => {
    const { container } = render(<BreakdownList slices={SLICES} />)
    const bars = [...container.querySelectorAll<HTMLElement>('li .dash-grow')]
    for (const bar of bars) {
      expect(bar).toHaveClass('dash-grow', 'bg-primary')
    }
    expect(bars.map((b) => b.style.getPropertyValue('--dash-delay'))).toEqual(['0ms', '60ms', '120ms'])
  })

  // QA #14 (Q2): a name that is cut off reads whole in a tooltip, and a name in the other script
  // aligns to its own start.
  it('puts each name in a tooltip and sets its direction from its text', () => {
    render(<BreakdownList slices={[{ key: 'a', label: 'تقرير سنوي', value: 3, share: 1 }]} />)
    const name = screen.getByText('تقرير سنوي')
    expect(name).toHaveAttribute('title', 'تقرير سنوي')
    expect(name).toHaveAttribute('dir', 'auto')
  })

  it('renders nothing but an empty list for no slices', () => {
    render(<BreakdownList slices={[]} />)
    expect(screen.getByRole('list')).toBeEmptyDOMElement()
  })

  // PF-40: the figure follows the UI language (grouping), not the browser's locale.
  it('groups the figure by the UI language', async () => {
    await act(async () => { await i18n.changeLanguage('de') })
    render(<BreakdownList slices={[{ key: 'pdf', label: 'PDF', value: 12345, share: 1 }]} />)
    expect(screen.getByText('12.345')).toBeInTheDocument()
  })
})
