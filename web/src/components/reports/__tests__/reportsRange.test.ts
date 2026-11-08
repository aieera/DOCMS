// reportsRange (SP5 Task 13): the Overview's range parameter, the slice of the 12-month series it
// selects, and the label that names the slice. Months are UTC, as the series is.
import { afterEach, describe, expect, it } from 'vitest'
import i18n from 'i18next'

import { parseReportRange, rangeLabel, sliceRange } from '../reportsRange'
import { monthPoints } from './overviewFixtures'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('parseReportRange', () => {
  it.each(['12m', '6m', 'ytd'])('accepts %s', (v) => {
    expect(parseReportRange(v)).toBe(v)
  })

  it.each([undefined, null, '', '3m', '12M', 'YTD', ' 6m', 6, true, {}, ['6m']])('reads %j as 12m', (v) => {
    expect(parseReportRange(v)).toBe('12m')
  })
})

describe('sliceRange', () => {
  const twelve = monthPoints('2026-10', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])

  it('keeps all twelve points for 12m', () => {
    expect(sliceRange(twelve, '12m', new Date('2026-10-15T00:00:00Z'))).toEqual(twelve)
  })

  it('keeps the last six for 6m', () => {
    const got = sliceRange(twelve, '6m', new Date('2026-10-15T00:00:00Z'))
    expect(got).toEqual(twelve.slice(6))
    expect(got.map((p) => p.label)).toEqual(['May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'])
  })

  it('keeps January through the current month for ytd', () => {
    const got = sliceRange(twelve, 'ytd', new Date('2026-10-15T00:00:00Z'))
    expect(got).toHaveLength(10)
    expect(got[0].iso).toBe('2026-01-01T00:00:00.000Z')
    expect(got[9].iso).toBe('2026-10-01T00:00:00.000Z')
  })

  it('keeps one point for ytd in January and all twelve in December', () => {
    expect(sliceRange(twelve, 'ytd', new Date('2026-01-31T12:00:00Z'))).toEqual(twelve.slice(-1))
    expect(sliceRange(twelve, 'ytd', new Date('2026-12-31T23:59:59Z'))).toHaveLength(12)
  })

  it('counts the month in UTC, not in the viewer\'s zone', () => {
    // 01:00 on 1 January in UTC+5 is still 31 December in UTC: the year to date is twelve months.
    expect(sliceRange(twelve, 'ytd', new Date('2026-01-01T01:00:00+05:00'))).toHaveLength(12)
    // 23:00 on 31 December in UTC-5 is already January in UTC.
    expect(sliceRange(twelve, 'ytd', new Date('2025-12-31T23:00:00-05:00'))).toHaveLength(1)
  })

  it('returns what there is when the series is shorter than the range asks for', () => {
    const three = monthPoints('2026-10', [1, 2, 3])
    expect(sliceRange(three, '6m', new Date('2026-10-15T00:00:00Z'))).toEqual(three)
    expect(sliceRange(three, 'ytd', new Date('2026-10-15T00:00:00Z'))).toEqual(three)
    expect(sliceRange(three, '12m', new Date('2026-10-15T00:00:00Z'))).toEqual(three)
  })

  it('returns [] for no points, whatever the range', () => {
    for (const range of ['12m', '6m', 'ytd'] as const) {
      expect(sliceRange([], range, new Date('2026-10-15T00:00:00Z'))).toEqual([])
    }
  })

  it('does not change the points it is given', () => {
    const copy = twelve.map((p) => ({ ...p }))
    sliceRange(twelve, '6m', new Date('2026-10-15T00:00:00Z'))
    expect(twelve).toEqual(copy)
  })
})

describe('rangeLabel', () => {
  it('drops the first year when both ends fall in one year', () => {
    expect(rangeLabel(monthPoints('2026-10', [1, 1, 1, 1, 1, 1]))).toBe('May – Oct 2026')
    expect(rangeLabel(monthPoints('2026-12', Array(12).fill(1)))).toBe('Jan – Dec 2026')
  })

  it('keeps both years when the range crosses a year boundary', () => {
    expect(rangeLabel(monthPoints('2026-10', Array(12).fill(1)))).toBe('Nov 2025 – Oct 2026')
  })

  it('names a single month once, with its year', () => {
    expect(rangeLabel(monthPoints('2026-10', [4]))).toBe('Oct 2026')
  })

  it('is empty for no points', () => {
    expect(rangeLabel([])).toBe('')
  })

  it('follows the UI language and keeps Latin digits', async () => {
    await i18n.changeLanguage('ar')
    const label = rangeLabel(monthPoints('2026-10', [1, 1, 1, 1, 1, 1]))
    expect(label).toBe('مايو – أكتوبر 2026')
    await i18n.changeLanguage('en')
    expect(rangeLabel(monthPoints('2025-12', [1, 1]))).toBe('Nov – Dec 2025')
  })
})
