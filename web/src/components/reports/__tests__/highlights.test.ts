// computeHighlights (SP5 Task 13): the three rule rows of the Reports Overview, first match per row.
// Table-driven on the boundaries the spec names (the 4-document floor, the 50% line, one month
// versus several). The catalogue strings the keys resolve to are in highlights.strings.test.ts.
import { afterEach, describe, expect, it } from 'vitest'
import i18n from 'i18next'
import { CalendarDays, FilePen, PieChart } from 'lucide-react'

import arCommon from '../../../../public/locales/ar/common.json'
import { computeHighlights } from '../highlights'
import { NOW, half, hlInput as input, hlRow, monthPoints, year } from './overviewFixtures'

// Every test that switches to Arabic comes back to English, whatever the order the cases run in.
afterEach(async () => {
  await i18n.changeLanguage('en')
})

const OF_TOTAL = 'reports.hl.of_total_note'

const row = hlRow

describe('timing', () => {
  it('says nothing was added when the period total is 0, with a hint to widen it on 6m and ytd only', () => {
    const none12 = row('timing', { range: '12m', activity: year({}) })!
    expect(none12.titleKey).toBe('reports.hl.timing_none')
    expect(none12.noteKey).toBeUndefined()
    for (const range of ['6m', 'ytd'] as const) {
      const none = row('timing', { range, activity: half({}) })!
      expect(none.titleKey).toBe('reports.hl.timing_none')
      expect(none.noteKey).toBe('reports.hl.timing_none_note')
    }
  })

  describe('no points at all (monthSeries gives [] when all 12 months are empty)', () => {
    const NONE = 'reports.hl.timing_none'

    it('is no timing row for a tenant with no documents: there is nothing to say yet', () => {
      for (const range of ['12m', '6m', 'ytd'] as const) {
        expect(row('timing', { range, activity: [] })).toBeUndefined()
        expect(row('timing', { range, activity: [], lifecycle: [{ state: 'draft', count: 0 }], workspaces: [{ name: 'Default', documents: 0 }] }))
          .toBeUndefined()
      }
    })

    it('is "nothing was added in this period" on every range when the lifecycle shows documents (a library older than a year)', () => {
      const lifecycle = [{ state: 'active', count: 40 }]
      for (const range of ['12m', '6m', 'ytd'] as const) {
        expect(row('timing', { range, activity: [], lifecycle })).toMatchObject({ titleKey: NONE })
      }
    })

    it('offers no longer range, because no range has anything to show (12m says the same)', () => {
      const lifecycle = [{ state: 'active', count: 40 }]
      for (const range of ['6m', 'ytd'] as const) {
        expect(row('timing', { range, activity: [], lifecycle })!.noteKey).toBeUndefined()
      }
    })

    it('says the same when only the workspace counts show documents', () => {
      const workspaces = [{ name: 'Default', documents: 7 }]
      expect(row('timing', { range: '12m', activity: [], workspaces })!.titleKey).toBe(NONE)
      expect(row('timing', { range: 'ytd', activity: [], workspaces })!.titleKey).toBe(NONE)
    })

    it('does not count a value that is not a number as a document', () => {
      expect(row('timing', { activity: [], lifecycle: [{ state: 'draft', count: Number.NaN }], workspaces: [{ name: 'A', documents: Number.NaN }] }))
        .toBeUndefined()
    })
  })

  it('reports all documents in one month when one month holds them and the total is at least 2', () => {
    const h = row('timing', { activity: year({ 9: 2 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_all')
    expect(h.noteKey).toBe('reports.hl.timing_all_note')
    expect(h.values).toEqual({ count: 2, month: 'August 2026' })
  })

  it('leaves out "nothing since" when that month is the current one', () => {
    const h = row('timing', { activity: year({ 11: 5 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_all')
    expect(h.noteKey).toBeUndefined()
    expect(h.values).toEqual({ count: 5, month: 'October 2026' })
  })

  it('does not use "all" for a single document: it is the busiest month', () => {
    const h = row('timing', { activity: year({ 9: 1 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_busiest')
    expect(h.values).toEqual({ month: 'August 2026', count: 1 })
  })

  it('is the busiest month when the total is under 4, even with a majority (2 of 3)', () => {
    const h = row('timing', { activity: year({ 3: 2, 9: 1 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_busiest')
    expect(h.noteKey).toBe('reports.hl.timing_busiest_note')
    expect(h.values).toEqual({ month: 'February 2026', count: 2 })
  })

  it('is "most" at exactly half of 4 documents, and a tie keeps the first month', () => {
    const h = row('timing', { activity: year({ 3: 2, 9: 2 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_most')
    expect(h.noteKey).toBe(OF_TOTAL)
    expect(h.values).toEqual({ month: 'February 2026', count: 2, total: '4' })
  })

  it('is the busiest month, not "most", when 4 documents spread evenly', () => {
    const h = row('timing', { activity: year({ 1: 1, 4: 1, 7: 1, 9: 1 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_busiest')
    expect(h.values).toEqual({ month: 'December 2025', count: 1 })
  })

  it.each([
    // [months, expected title]: the 50% line is exact, never rounded.
    [{ 1: 3, 5: 1, 6: 1 }, 'timing_most'], // 3 of 5
    [{ 1: 3, 5: 2, 6: 2 }, 'timing_busiest'], // 3 of 7 is under half
    [{ 1: 4, 5: 2, 6: 2 }, 'timing_most'], // 4 of 8 is exactly half
    [{ 1: 3, 5: 3, 6: 3 }, 'timing_busiest'], // a third
  ])('applies the 50%% line exactly: %j -> %s', (put, title) => {
    expect(row('timing', { activity: year(put) })!.titleKey).toBe(`reports.hl.${title}`)
  })

  it('formats the total it prints and keeps the plural count a number', () => {
    const h = row('timing', { activity: year({ 2: 700, 8: 500 }) })!
    expect(h.titleKey).toBe('reports.hl.timing_most')
    expect(h.values).toEqual({ month: 'January 2026', count: 700, total: '1,200' })
  })

  it('names months without a year when the range stays inside one year, and with it when it does not', () => {
    expect(row('timing', { range: '6m', activity: half({ 3: 6 }) })!.values.month).toBe('August')
    expect(row('timing', { activity: year({ 9: 6 }) })!.values.month).toBe('August 2026')
    // Same calendar year, 12 points Jan to Dec: no year.
    expect(
      row('timing', { activity: monthPoints('2026-12', [0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0]) })!.values.month,
    ).toBe('September')
  })

  it('names months in the UI language', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    expect(row('timing', { range: '6m', activity: half({ 3: 6 }) })!.values.month).toBe('أغسطس')
  })
})

describe('the list', () => {
  const full = input({
    activity: year({ 9: 6 }),
    lifecycle: [{ state: 'draft', count: 6 }],
    workspaces: [{ name: 'A', documents: 6 }, { name: 'B', documents: 0 }],
  })

  it('is timing, lifecycle, concentration, in that order, with their icons', () => {
    const list = computeHighlights(full, NOW)
    expect(list.map((h) => h.id)).toEqual(['timing', 'lifecycle', 'concentration'])
    expect(list.map((h) => h.icon)).toEqual([CalendarDays, FilePen, PieChart])
  })

  it('leaves out a row that matches nothing and keeps the order of the rest', () => {
    const list = computeHighlights({ ...full, lifecycle: [{ state: 'draft', count: 1 }, { state: 'archived', count: 9 }] }, NOW)
    expect(list.map((h) => h.id)).toEqual(['timing', 'concentration'])
  })

  it('gives a library older than a year the "nothing in this period" row first, then the rest', () => {
    const list = computeHighlights(
      input({ lifecycle: [{ state: 'active', count: 40 }], workspaces: [{ name: 'A', documents: 30 }, { name: 'B', documents: 10 }] }),
      NOW,
    )
    expect(list.map((h) => h.titleKey)).toEqual([
      'reports.hl.timing_none', 'reports.hl.lifecycle_approved', 'reports.hl.concentration',
    ])
  })

  it('is [] for an input that matches nothing: the empty library of a new tenant', () => {
    expect(computeHighlights(input(), NOW)).toEqual([])
    expect(computeHighlights(input({ range: 'ytd' }), NOW)).toEqual([])
  })

  it('shows only timing for a library that is one workspace and has no lifecycle breakdown to rule on', () => {
    const list = computeHighlights(
      input({ activity: year({ 9: 1 }), lifecycle: [{ state: 'archived', count: 1 }], workspaces: [{ name: 'A', documents: 1 }] }),
      NOW,
    )
    expect(list.map((h) => h.id)).toEqual(['timing'])
  })
})
