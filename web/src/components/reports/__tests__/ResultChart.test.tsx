// The Reports chart in Arabic (QA #14, ruling R-7): under RTL the value axis sits on the right
// edge and the categories run right to left, as on the dashboard chart (ADR 0108). jsdom has no
// layout, so ResponsiveContainer is handed a fixed 600x300 canvas here and the tick positions are
// real.
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import type { QueryResult } from '@/api/analytics'
import { OTHER_SEGMENT_COLOR } from '@/components/dashboard/chartTheme'
import { ResultChart } from '../ResultChart'

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 600, height: 300 }}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 300 })
          : children}
      </div>
    ),
  }
})

// Bars are sorted by size (eu, us, me); a line keeps the service's order (the same here).
const RESULT: QueryResult = { columns: ['region_pin', 'count'], rows: [['eu', 30], ['us', 20], ['me', 10]] }

const ticks = (container: HTMLElement, axis: 'xAxis' | 'yAxis') =>
  [...container.querySelectorAll(`.recharts-${axis} .recharts-cartesian-axis-tick-value`)].map((n) => ({
    text: n.textContent ?? '',
    x: Number(n.getAttribute('x')),
  }))
const xOf = (container: HTMLElement, text: string) => {
  const tick = ticks(container, 'xAxis').find((t) => t.text === text)
  expect(tick, `x tick "${text}"`).toBeDefined()
  return tick!.x
}

const draw = (chartType: 'bar' | 'line') =>
  render(<ResultChart result={RESULT} chartType={chartType} dimensionCount={1} dataset="documents" />)

describe('<ResultChart> axes and direction', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it.each(['bar', 'line'] as const)('%s chart in English: categories left to right, value axis on the left', (type) => {
    const { container } = draw(type)
    expect(xOf(container, 'eu')).toBeLessThan(xOf(container, 'me'))
    const values = ticks(container, 'yAxis')
    expect(values.length).toBeGreaterThan(1)
    for (const v of values) expect(v.x, `y tick ${v.text}`).toBeLessThan(300)
  })

  it.each(['bar', 'line'] as const)('%s chart in Arabic: categories right to left, value axis on the right', async (type) => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    const { container } = draw(type)
    expect(xOf(container, 'eu')).toBeGreaterThan(xOf(container, 'me'))
    const values = ticks(container, 'yAxis')
    expect(values.length).toBeGreaterThan(1)
    // 600px canvas: an axis on the physical right has its ticks past the midpoint.
    for (const v of values) expect(v.x, `y tick ${v.text}`).toBeGreaterThan(300)
  })
})

const categories = (n: number): QueryResult => ({
  columns: ['region_pin', 'count'],
  rows: Array.from({ length: n }, (_, i) => [`region-${i + 1}`, 100 - i]),
})

const drawDonut = (result: QueryResult) =>
  render(<ResultChart result={result} chartType="pie" dimensionCount={1} dataset="documents" />)

/** The donut's legend, in slice order: each slice's name and the colour its key is drawn in. */
const legend = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-legend-item')].map((item) => ({
    name: item.textContent ?? '',
    fill: item.querySelector('path')?.getAttribute('fill'),
  }))

describe('<ResultChart> colours (spec 7.4)', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('draws bars in the lead chart token', async () => {
    const { container } = draw('bar')
    // Recharts grows the bars in, and draws no rectangle while one has no height.
    const bars = () => [...container.querySelectorAll('.recharts-bar-rectangle path')]
    await waitFor(() => expect(bars()).toHaveLength(3))
    for (const bar of bars()) expect(bar).toHaveAttribute('fill', 'var(--chart-1)')
  })

  it('draws the line in the lead chart token', () => {
    const { container } = draw('line')
    expect(container.querySelector('.recharts-line-curve')).toHaveAttribute('stroke', 'var(--chart-1)')
  })

  it('gives each of up to five categories its own chart token and folds nothing', () => {
    const { container } = drawDonut(categories(5))
    expect(legend(container)).toEqual([
      { name: 'region-1', fill: 'var(--chart-1)' },
      { name: 'region-2', fill: 'var(--chart-2)' },
      { name: 'region-3', fill: 'var(--chart-3)' },
      { name: 'region-4', fill: 'var(--chart-4)' },
      { name: 'region-5', fill: 'var(--chart-5)' },
    ])
  })

  it('folds seven categories into five and a neutral Other', () => {
    const { container } = drawDonut(categories(7))
    const slices = legend(container)
    expect(slices.map((s) => s.name)).toEqual(['region-1', 'region-2', 'region-3', 'region-4', 'region-5', 'Other'])
    expect(slices[5].fill).toBe(OTHER_SEGMENT_COLOR)
  })

  it('folds a sixth category too: past five, not past six', () => {
    const { container } = drawDonut(categories(6))
    const slices = legend(container)
    expect(slices.map((s) => s.name)).toEqual(['region-1', 'region-2', 'region-3', 'region-4', 'region-5', 'Other'])
    expect(slices[5].fill).toBe(OTHER_SEGMENT_COLOR)
  })

  it('keeps the folded slice neutral under Arabic, where its label is translated', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    const slices = legend(drawDonut(categories(7)).container)
    expect(slices[5]).toEqual({ name: 'أخرى', fill: OTHER_SEGMENT_COLOR })
  })

  it('finds the folded slice by a flag, not by its name: a category called Other keeps its colour', () => {
    const named: QueryResult = { columns: ['region_pin', 'count'], rows: [['Other', 90], ['eu', 80]] }
    expect(legend(drawDonut(named).container)).toEqual([
      { name: 'Other', fill: 'var(--chart-1)' },
      { name: 'eu', fill: 'var(--chart-2)' },
    ])
  })
})

describe('<ResultChart> donut for assistive technology', () => {
  it('leaves the figures to the table: no unnamed slice is exposed, and the pie is no tab stop', async () => {
    const { container } = drawDonut(categories(3))
    await waitFor(() => expect(container.querySelectorAll('.recharts-pie-sector path')).toHaveLength(3))
    const exposed = [...container.querySelectorAll('[role="img"]')].filter((el) => !el.closest('[aria-hidden="true"]'))
    expect(exposed).toEqual([])
    expect(container.querySelector('.recharts-pie')).toHaveAttribute('tabindex', '-1')
  })
})
