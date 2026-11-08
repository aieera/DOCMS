import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { DocumentsAddedBars } from '../DocumentsAddedBars'
import type { Point } from '../metrics'

// jsdom has no layout, so recharts' ResponsiveContainer measures 0x0 and
// draws nothing. Hand the chart fixed dimensions, in this file only, so the
// bars and their value labels can be asserted on.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 600, height: 180 }}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 180 })
          : children}
      </div>
    ),
  }
})

// Reduced motion, so the bars (and their labels) are drawn in their final
// state on the first render instead of animating in from nothing.
function preferReducedMotion() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const series = (values: number[]): Point[] =>
  values.map((value, i) => ({
    label: MONTHS[i],
    iso: new Date(Date.UTC(2026, i, 1)).toISOString(),
    value,
  }))

const POINTS = series([100, 0, 500, 0, 40, 30, 20, 100, 90, 70, 60, 84])

const props = {
  points: POINTS,
  ariaLabel: '1,094 documents added from Jan 2026 to Dec 2026',
  tableCaption: 'Documents added per month',
  columnLabels: ['Month', 'Documents'] as [string, string],
}

// A browser whose own locale is Arabic (Egypt): `Number#toLocaleString()` would print Arabic-Indic digits.
function browserLocaleIsArabicIndic() {
  const arabicIndic = new Intl.NumberFormat('ar-EG')
  vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (this: number) {
    return arabicIndic.format(this)
  })
}

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('DocumentsAddedBars', () => {
  it('is one image with the caller\'s text alternative', () => {
    render(<DocumentsAddedBars {...props} />)
    expect(screen.getByRole('img', { name: props.ariaLabel })).toBeInTheDocument()
  })

  it('is 180px tall by default and takes another height', () => {
    const { rerender } = render(<DocumentsAddedBars {...props} />)
    expect(screen.getByRole('img')).toHaveStyle({ height: '180px' })
    rerender(<DocumentsAddedBars {...props} height={220} />)
    expect(screen.getByRole('img')).toHaveStyle({ height: '220px' })
  })

  it('carries the numbers in a hidden table with the given caption and column labels, one row per point', () => {
    render(<DocumentsAddedBars {...props} columnLabels={['Mois', 'Documents ajoutés']} tableCaption="Ajoutés par mois" />)
    const table = screen.getByRole('table', { name: 'Ajoutés par mois' })
    expect(within(table).getByRole('columnheader', { name: 'Mois' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'Documents ajoutés' })).toBeInTheDocument()
    // One header row plus one row per point, empty months included.
    expect(within(table).getAllByRole('row')).toHaveLength(1 + POINTS.length)
    expect(within(table).getByRole('cell', { name: '500' })).toBeInTheDocument()
  })

  it('draws the bars and their value labels on the first render under reduced motion, nothing for an empty month', () => {
    preferReducedMotion()
    const { container } = render(<DocumentsAddedBars {...props} />)

    const bars = container.querySelectorAll('.recharts-bar-rectangle path')
    expect(bars).toHaveLength(10)
    for (const bar of bars) expect(bar).toHaveAttribute('fill', 'var(--chart-1)')

    const labels = [...container.querySelectorAll('.recharts-label-list text')].map((n) => n.textContent)
    expect(labels).toEqual(['100', '500', '40', '30', '20', '100', '90', '70', '60', '84'])
  })

  it('writes a four-figure bar label compactly', () => {
    preferReducedMotion()
    const { container } = render(<DocumentsAddedBars {...props} points={series([1200, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])} />)
    const labels = [...container.querySelectorAll('.recharts-label-list text')].map((n) => n.textContent)
    expect(labels).toEqual(['1.2K'])
  })

  // The figures follow the UI language with Latin digits, not the browser's own locale (Global Constraints).
  it('shows the tooltip figure in Latin digits, grouped by the UI language', async () => {
    preferReducedMotion()
    browserLocaleIsArabicIndic()
    await act(async () => { await i18n.changeLanguage('ar') })
    const { container } = render(<DocumentsAddedBars {...props} points={series([12345, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])} />)

    const chart = container.querySelector('.recharts-wrapper')
    expect(chart).not.toBeNull()
    // The first month is 600px wide / 12; hover inside the first slot.
    fireEvent.mouseMove(chart as Element, { clientX: 60, clientY: 60 })

    const item = container.querySelector('.recharts-tooltip-item')
    expect(item, 'tooltip item').not.toBeNull()
    expect(item).toHaveTextContent('12,345')
    expect(item?.textContent).not.toMatch(/[\u0660-\u0669]/)
  })
})
