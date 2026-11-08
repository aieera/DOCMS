import { describe, it, expect, afterEach } from 'vitest'
import i18n from 'i18next'

import { chronologicalSeries, formatBucket, timeGrain } from '../timeBuckets'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('timeGrain', () => {
  it('knows the two time dimensions and nothing else', () => {
    expect(timeGrain('created_month')).toBe('month')
    expect(timeGrain('created_day')).toBe('day')
    expect(timeGrain('document_class')).toBeNull()
    expect(timeGrain(undefined)).toBeNull()
  })
})

describe('formatBucket (QA #11: "Sep 2026", not "2026-09")', () => {
  it('names a month by the locale month formatter, in UTC', () => {
    expect(formatBucket('2026-09', 'month')).toBe('Sep 2026')
    expect(formatBucket('2026-01', 'month')).toBe('Jan 2026')
  })

  it('names a day as a date', () => {
    expect(formatBucket('2026-09-03', 'day')).toBe('Sep 3, 2026')
  })

  it('uses Arabic month names with Latin digits in Arabic', async () => {
    await i18n.changeLanguage('ar')
    expect(formatBucket('2026-09', 'month')).toMatch(/سبتمبر 2026/)
  })

  it('leaves a value it cannot read as it is', () => {
    expect(formatBucket('not-a-month', 'month')).toBe('not-a-month')
  })
})

describe('chronologicalSeries (QA #11: empty months were skipped on the line chart)', () => {
  it('orders the buckets by time and fills the empty months between the first and the last with 0', () => {
    // The service orders by the measure, descending: the chart must not.
    const rows = [{ key: '2026-09', value: 7 }, { key: '2026-06', value: 2 }, { key: '2026-10', value: 1 }]
    expect(chronologicalSeries(rows, 'month', { truncated: false })).toEqual([
      { key: '2026-06', value: 2 },
      { key: '2026-07', value: 0 },
      { key: '2026-08', value: 0 },
      { key: '2026-09', value: 7 },
      { key: '2026-10', value: 1 },
    ])
  })

  it('fills across a year boundary and fills days too', () => {
    expect(chronologicalSeries([{ key: '2026-01', value: 1 }, { key: '2025-11', value: 3 }], 'month', { truncated: false })
      .map((p) => p.key)).toEqual(['2025-11', '2025-12', '2026-01'])
    expect(chronologicalSeries([{ key: '2026-03-01', value: 1 }, { key: '2026-02-27', value: 2 }], 'day', { truncated: false }))
      .toEqual([
        { key: '2026-02-27', value: 2 },
        { key: '2026-02-28', value: 0 },
        { key: '2026-03-01', value: 1 },
      ])
  })

  it('only sorts a result the row limit may have cut (a missing bucket there is unknown, not 0)', () => {
    const rows = [{ key: '2026-09', value: 7 }, { key: '2026-06', value: 2 }]
    expect(chronologicalSeries(rows, 'month', { truncated: true })).toEqual([
      { key: '2026-06', value: 2 },
      { key: '2026-09', value: 7 },
    ])
  })

  it('does not fill an implausibly long span, and keeps unreadable buckets at the end', () => {
    const wide = chronologicalSeries([{ key: '1990-01', value: 1 }, { key: '2026-01', value: 1 }], 'month', { truncated: false })
    expect(wide).toHaveLength(2)
    expect(chronologicalSeries([{ key: '', value: 4 }, { key: '2026-02', value: 1 }], 'month', { truncated: false }))
      .toEqual([{ key: '2026-02', value: 1 }, { key: '', value: 4 }])
  })
})
