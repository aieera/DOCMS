import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { DocumentsAddedBars } from '../DocumentsAddedBars'
import type { Point } from '../metrics'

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

// Six months, one bar each, in January to June order. The chart is handed a fixed 600px width (jsdom
// has no layout), so a tick's `x` says which side of the chart its month is on.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']
const POINTS: Point[] = MONTHS.map((label, i) => ({
  label,
  iso: new Date(Date.UTC(2026, i, 1)).toISOString(),
  value: (i + 1) * 10,
}))
const props = {
  points: POINTS,
  ariaLabel: 'Documents added',
  tableCaption: 'Documents added per month',
  columnLabels: ['Month', 'Documents'] as [string, string],
}

// The bars and their labels are drawn on the first render only under reduced motion.
function preferReducedMotion() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
}

const num = (n: Element | undefined, attr: string) => Number(n?.getAttribute(attr))
function axes(container: HTMLElement) {
  const month = (m: string) => [...container.querySelectorAll('.recharts-xAxis .recharts-cartesian-axis-tick-value')]
    .find((n) => n.textContent === m)
  const yTicks = [...container.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')]
  const labels = [...container.querySelectorAll('.recharts-label-list text')]
  return { month, yTicks, labels }
}

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await act(async () => { await i18n.changeLanguage('en') })
})

// ADR 0108 / QA #14: under RTL the months run right to left and the value axis moves to the inline
// end, which is the right edge. The Arabic bundle is loaded so the language really is Arabic, not
// just a direction flag.
describe('DocumentsAddedBars direction', () => {
  it('runs January to June left to right, with the value axis on the left, in English', () => {
    const { container } = render(<DocumentsAddedBars {...props} />)
    const { month, yTicks } = axes(container)
    expect(num(month('Jan'), 'x')).toBeLessThan(num(month('Jun'), 'x'))
    expect(yTicks.length).toBeGreaterThan(0)
    for (const tick of yTicks) {
      expect(tick).toHaveAttribute('text-anchor', 'end')
      expect(num(tick, 'x')).toBeLessThan(300)
    }
  })

  it('runs January at the right and June at the left, with the value axis on the right, in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { container } = render(<DocumentsAddedBars {...props} />)
    const { month, yTicks } = axes(container)
    expect(num(month('Jan'), 'x')).toBeGreaterThan(num(month('Jun'), 'x'))
    // The months keep their order along the axis: each is left of the one before it.
    const xs = MONTHS.map((m) => num(month(m), 'x'))
    expect(xs).toEqual([...xs].sort((a, b) => b - a))
    expect(yTicks.length).toBeGreaterThan(0)
    // Under RTL a line's `end` is the side it starts drawing away from the plot, so the tick runs
    // outward, off the bars (journey 64 measures it: `start` drew it over the oldest month).
    for (const tick of yTicks) {
      expect(tick).toHaveAttribute('text-anchor', 'end')
      expect(num(tick, 'x')).toBeGreaterThan(300)
    }
  })

  it('keeps each bar\'s value label over its own month in Arabic', async () => {
    preferReducedMotion()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { container } = render(<DocumentsAddedBars {...props} />)
    const { month, labels } = axes(container)
    expect(labels.map((l) => l.textContent)).toEqual(['10', '20', '30', '40', '50', '60'])
    // Label i is the label of month i; the bar's centre is its tick.
    labels.forEach((label, i) => {
      expect(Math.abs(num(label, 'x') - num(month(MONTHS[i]), 'x'))).toBeLessThanOrEqual(1)
    })
    // So January's label sits furthest along the x axis.
    expect(num(labels[0], 'x')).toBeGreaterThan(num(labels[5], 'x'))
  })
})
