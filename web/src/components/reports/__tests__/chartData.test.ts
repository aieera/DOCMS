import { describe, it, expect } from 'vitest'

import { chartPoints, tableRows } from '../chartData'

const monthly = { columns: ['created_month', 'count'], rows: [['2026-09', 7], ['2026-06', 2], ['2026-10', 1]] }

describe('chartPoints (QA #11)', () => {
  it('draws a time dimension in time order with the empty months at 0, named "Sep 2026"', () => {
    expect(chartPoints(monthly, 1, 'line')).toEqual([
      { name: 'Jun 2026', value: 2 },
      { name: 'Jul 2026', value: 0 },
      { name: 'Aug 2026', value: 0 },
      { name: 'Sep 2026', value: 7 },
      { name: 'Oct 2026', value: 1 },
    ])
    // A bar chart over time keeps time order too (no sort by size).
    expect(chartPoints(monthly, 1, 'bar').map((p) => p.name)).toEqual(['Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026'])
  })

  it('leaves the empty months out of a donut (a 0 slice is no slice), largest first', () => {
    expect(chartPoints(monthly, 1, 'pie')).toEqual([
      { name: 'Sep 2026', value: 7 },
      { name: 'Jun 2026', value: 2 },
      { name: 'Oct 2026', value: 1 },
    ])
  })

  it('sorts categories by size for bars and donuts, and names values for people', () => {
    const byFormat = { columns: ['mime_type', 'count'], rows: [['image/png', 1], ['application/pdf', 4], ['', 2]] }
    expect(chartPoints(byFormat, 1, 'bar')).toEqual([
      { name: 'PDF', value: 4 },
      { name: '(uncategorized)', value: 2 },
      { name: 'PNG', value: 1 },
    ])
  })

  it('joins two dimensions and does not fill them', () => {
    const two = { columns: ['created_month', 'status', 'count'], rows: [['2026-09', 'open', 3], ['2026-06', 'done', 1]] }
    expect(chartPoints(two, 2, 'line')).toEqual([
      { name: 'Sep 2026 · open', value: 3 },
      { name: 'Jun 2026 · done', value: 1 },
    ])
  })

  it('does not fill a result the row limit may have cut', () => {
    const rows = Array.from({ length: 100 }, (_, i) => [`2026-01-${String((i % 28) + 1).padStart(2, '0')}`, 1])
    const full = { columns: ['created_day', 'count'], rows: [...rows.slice(0, 98), ['2025-01-01', 1], ['2026-12-31', 1]] }
    expect(chartPoints(full, 1, 'line').length).toBeLessThanOrEqual(100)
  })
})

describe('tableRows', () => {
  it('orders a time dimension by time and keeps every other result in the service order', () => {
    expect(tableRows(monthly, 1).map((r) => r[0])).toEqual(['2026-06', '2026-09', '2026-10'])
    const byClass = { columns: ['document_class', 'count'], rows: [['invoice', 9], ['contract', 4]] }
    expect(tableRows(byClass, 1)).toEqual(byClass.rows)
  })
})
