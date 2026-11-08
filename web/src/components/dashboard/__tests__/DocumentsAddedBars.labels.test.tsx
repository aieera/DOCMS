// What fits over a bar. A value label is skipped when it is wider than the band it stands in, so
// neighbours never print over each other. English compact figures ("1.2K") fit a phone's band as
// they always have; Arabic ones («1.2 ألف») are twice as wide. Journey 64 measures the real text.
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { DocumentsAddedBars } from '../DocumentsAddedBars'
import type { Point } from '../metrics'

const chart = vi.hoisted(() => ({ width: 316 }))

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: chart.width, height: 180 }}>
        {isValidElement(children)
          ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: chart.width, height: 180 })
          : children}
      </div>
    ),
  }
})

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const series = (values: number[]): Point[] => values.map((value, i) => ({
  label: MONTHS[i],
  iso: new Date(Date.UTC(2026, i, 1)).toISOString(),
  value,
}))
const DENSE = series([1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2100, 2200, 2300])

const drawn = (points: Point[]) => {
  const { container } = render(
    <DocumentsAddedBars points={points} ariaLabel="Documents added" tableCaption="Per month" columnLabels={['Month', 'Documents']} />,
  )
  return [...container.querySelectorAll('.recharts-label-list text')].map((l) => l.textContent)
}
const yTicks = (points: Point[]) => {
  const { container } = render(
    <DocumentsAddedBars points={points} ariaLabel="Documents added" tableCaption="Per month" columnLabels={['Month', 'Documents']} />,
  )
  return [...container.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')]
}
const arabic = async () => {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
}

beforeEach(() => {
  chart.width = 316
  // The bars and their labels are drawn on the first render only under reduced motion.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }))
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('DocumentsAddedBars value labels', () => {
  it('draws every month past 1,000 on a phone in English, as it always has', () => {
    expect(drawn(DENSE)).toEqual(['1.2K', '1.3K', '1.4K', '1.5K', '1.6K', '1.7K', '1.8K', '1.9K', '2K', '2.1K', '2.2K', '2.3K'])
  })

  it('skips a label wider than its band on a phone in Arabic', async () => {
    await arabic()
    expect(drawn(DENSE)).toEqual([])
  })

  it('keeps the Arabic figures that fit, beside the ones it skips', async () => {
    await arabic()
    expect(drawn(series([1200, 300, 1400, 20, 0, 1800, 5, 2000, 900, 2200, 11, 2400]))).toEqual(['300', '20', '5', '900', '11'])
  })

  it('draws Arabic labels past 1,000 again once the band is wide enough', async () => {
    await arabic()
    chart.width = 720
    expect(drawn(DENSE)).toHaveLength(12)
  })

  it('skips what does not fit a narrower chart in English too, and keeps what does', () => {
    chart.width = 240
    expect(drawn(DENSE)).toEqual(['2K'])
  })

  it('draws nothing for an empty month, whatever the band', () => {
    expect(drawn(series([0, 7, 0]))).toEqual(['7'])
  })
})

describe('DocumentsAddedBars value axis', () => {
  it('stays where it was in English: 36px wide on the left', () => {
    for (const tick of yTicks(DENSE)) {
      expect(tick).toHaveAttribute('text-anchor', 'end')
      expect(Number(tick.getAttribute('x'))).toBe(28)
    }
  })

  it('takes 52px on the right in Arabic, enough for a label such as «2.3 ألف»', async () => {
    await arabic()
    for (const tick of yTicks(DENSE)) expect(Number(tick.getAttribute('x'))).toBe(316 - 52 + 8)
  })
})
