import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import { DocumentsAddedChart } from '../DocumentsAddedChart'
import * as metricsHook from '../useDashboardMetrics'
import type { Point } from '../metrics'
import arCommon from '../../../../public/locales/ar/common.json'

// jsdom has no layout; give recharts a fixed canvas (as DocumentsAddedChart.test.tsx does).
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

const emptyMetrics = {
  activity: [], lifecycle: [], fileTypes: [], fileTypesTotal: 0, contributors: [],
  isLoading: false, isError: false, isUnavailable: false, refetch: vi.fn(),
}

const series = (values: number[]): Point[] =>
  values.map((value, i) => ({
    label: String(i + 1),
    iso: new Date(Date.UTC(2026, i, 1)).toISOString(),
    value,
  }))

afterEach(async () => {
  // Unmount first: switching the language re-renders anything still mounted, and by then the metrics
  // spy is gone and the real query hook would run.
  cleanup()
  vi.restoreAllMocks()
  await act(async () => { await i18n.changeLanguage('en') })
})

// The 12-month total (stat and chart summary) follows the UI language with Latin digits, whatever the
// browser's own locale is (Global Constraints: numbers only through lib/formatters).
describe('DocumentsAddedChart figures', () => {
  const activity = series([12000, 345, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])

  it('writes the total in Latin digits in Arabic, even in a browser whose locale prints Arabic-Indic', async () => {
    const arabicIndic = new Intl.NumberFormat('ar-EG')
    vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (this: number) {
      return arabicIndic.format(this)
    })
    vi.spyOn(metricsHook, 'useDashboardMetrics').mockReturnValue({ ...emptyMetrics, activity })
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    render(<DocumentsAddedChart />)

    const stat = screen.getByText(arCommon.dashboard.widgets.last_12_months).nextElementSibling
    expect(stat).toHaveTextContent('12,345')
    expect(stat?.textContent).not.toMatch(/[٠-٩]/)
    const summary = screen.getByRole('img').getAttribute('aria-label') ?? ''
    expect(summary).toContain('12,345')
    expect(summary).not.toMatch(/[٠-٩]/)
  })

  it('groups the total by the UI language, not the browser locale', async () => {
    vi.spyOn(metricsHook, 'useDashboardMetrics').mockReturnValue({ ...emptyMetrics, activity })
    await act(async () => { await i18n.changeLanguage('de') })
    render(<DocumentsAddedChart />)
    expect(screen.getByText('Last 12 months').nextElementSibling).toHaveTextContent('12.345')
  })
})
