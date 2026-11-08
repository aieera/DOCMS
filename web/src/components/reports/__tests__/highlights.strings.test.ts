// The catalogue strings reports.hl.* keys resolve to (SP5 Task 13): every key computeHighlights can
// name exists in en and ar, resolves to a sentence with the figures in it, and agrees with its count.
import { afterEach, describe, expect, it } from 'vitest'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import enCommon from '../../../../public/locales/en/common.json'
import { computeHighlights, type Highlight, type HighlightInput } from '../highlights'
import { NOW, half, hlInput as input, year } from './overviewFixtures'

const OF_TOTAL = 'reports.hl.of_total_note'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('the catalogue strings the keys resolve to', () => {
  const sample = (): Highlight[] => [
    ...computeHighlights(input({ range: '6m', activity: half({}) }), NOW),
    ...computeHighlights(input({ activity: year({ 9: 2 }) }), NOW),
    ...computeHighlights(input({ activity: year({ 3: 700, 9: 500 }) }), NOW),
    ...computeHighlights(input({ activity: year({ 3: 3, 5: 2, 9: 2 }) }), NOW),
    ...computeHighlights(input({ activity: year({ 11: 5 }) }), NOW),
    ...computeHighlights(input({ lifecycle: [{ state: 'draft', count: 1000 }] }), NOW),
    ...computeHighlights(input({ lifecycle: [{ state: 'draft', count: 500 }, { state: 'archived', count: 500 }] }), NOW),
    ...computeHighlights(input({ lifecycle: [{ state: 'in_review', count: 1 }, { state: 'archived', count: 9 }] }), NOW),
    ...computeHighlights(input({ lifecycle: [{ state: 'in_review', count: 12 }, { state: 'archived', count: 9 }] }), NOW),
    ...computeHighlights(input({ lifecycle: [{ state: 'active', count: 800 }, { state: 'archived', count: 200 }] }), NOW),
    ...computeHighlights(input({ workspaces: [{ name: 'Contracts', documents: 60 }, { name: 'Legal', documents: 40 }] }), NOW),
    ...computeHighlights(input({ workspaces: [{ name: 'Contracts', documents: 60 }, { name: 'Legal', documents: 40 }, { name: 'Old', documents: 0 }] }), NOW),
    ...computeHighlights(input({ workspaces: [{ name: 'Contracts', documents: 60 }, { name: 'Legal', documents: 40 }, { name: 'Old', documents: 0 }, { name: 'Gone', documents: 0 }] }), NOW),
  ]
  const texts = (lng: 'en' | 'ar') =>
    sample().flatMap((h) => [h.titleKey, h.noteKey].filter(Boolean).map((k) => i18n.t(k!, { ...h.values, lng })))
  const strip = (s: string) => s.replace(/[⁦-⁩‎‏]/g, '')

  it('resolves every title and note to a sentence, never to a key path, in both languages', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    for (const lng of ['en', 'ar'] as const) {
      for (const text of texts(lng)) {
        expect(text, text).not.toMatch(/reports\.hl\./)
        expect(text, text).not.toMatch(/\{\{|NaN|undefined|Infinity/)
      }
    }
  })

  it('names every catalogue key it has and no key it lacks (no dead string, no missing one)', () => {
    const named = new Set(sample().flatMap((h) => [h.titleKey, h.noteKey].filter((k): k is string => !!k)))
    const catalogued = new Set(
      Object.keys(enCommon.reports.hl).map((k) => `reports.hl.${k.replace(/_(one|other)$/, '')}`),
    )
    expect([...named].sort()).toEqual([...catalogued].sort())
  })

  it('prints the English sentences of the spec', () => {
    const t = (h: Highlight) => strip(i18n.t(h.titleKey, h.values))
    const n = (h: Highlight) => strip(i18n.t(h.noteKey!, h.values))
    const [none, all, most, busiest, single] = [
      ...computeHighlights(input({ range: '6m', activity: half({}) }), NOW).slice(0, 1),
      ...computeHighlights(input({ activity: year({ 9: 2 }) }), NOW).slice(0, 1),
      ...computeHighlights(input({ activity: year({ 3: 700, 9: 500 }) }), NOW).slice(0, 1),
      ...computeHighlights(input({ activity: year({ 3: 3, 5: 2, 9: 2 }) }), NOW).slice(0, 1),
      ...computeHighlights(input({ activity: year({ 3: 1 }) }), NOW).slice(0, 1),
    ]
    expect([t(none), n(none)]).toEqual(['No documents were added in this period', 'Try a longer range.'])
    expect([t(all), n(all)]).toEqual(['All 2 documents arrived in August 2026', 'Nothing has been added since August 2026.'])
    expect([t(most), n(most)]).toEqual(['Most documents arrived in February 2026', '700 of 1,200 documents.'])
    expect([t(busiest), n(busiest)]).toEqual(['February 2026 was the busiest month', '3 documents added.'])
    expect(t(single)).toBe('February 2026 was the busiest month')
    expect(n(single)).toBe('1 document added.')
  })

  it('prints the lifecycle and concentration sentences, with plural agreement', () => {
    const find = (id: string, over: Partial<HighlightInput>) => {
      const h = computeHighlights(input(over), NOW).find((x) => x.id === id)!
      return [strip(i18n.t(h.titleKey, h.values)), h.noteKey ? strip(i18n.t(h.noteKey, h.values)) : ''] as const
    }
    expect(find('lifecycle', { lifecycle: [{ state: 'draft', count: 7 }] })).toEqual([
      'Every document is still a draft', 'None has been submitted for approval yet.',
    ])
    expect(find('lifecycle', { lifecycle: [{ state: 'draft', count: 500 }, { state: 'archived', count: 500 }] })).toEqual([
      '50% of documents are drafts', '500 of 1,000 documents.',
    ])
    expect(find('lifecycle', { lifecycle: [{ state: 'in_review', count: 1 }, { state: 'archived', count: 9 }] })).toEqual([
      '1 document is waiting for approval', 'Open Tasks to see who they are waiting on.',
    ])
    expect(find('lifecycle', { lifecycle: [{ state: 'in_review', count: 12 }, { state: 'archived', count: 9 }] })[0])
      .toBe('12 documents are waiting for approval')
    expect(find('lifecycle', { lifecycle: [{ state: 'active', count: 800 }, { state: 'archived', count: 200 }] })).toEqual([
      'Most documents are approved', '800 of 1,000 documents.',
    ])
    const two = [{ name: 'Contracts', documents: 60 }, { name: 'Legal', documents: 40 }]
    expect(find('concentration', { workspaces: two })).toEqual([
      '60% of the library is in Contracts', '60 of 100 documents.',
    ])
    expect(find('concentration', { workspaces: [...two, { name: 'Old', documents: 0 }] })).toEqual([
      '60% of the library is in Contracts', '60 of 100 documents. Old has none yet.',
    ])
    expect(find('concentration', { workspaces: [...two, { name: 'Old', documents: 0 }, { name: 'Gone', documents: 0 }] })).toEqual([
      '60% of the library is in Contracts', '60 of 100 documents. 2 workspaces have none yet.',
    ])
  })

  it('writes the Arabic approval sentences with the approval wording, not the old one', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    const approved = computeHighlights(input({ lifecycle: [{ state: 'active', count: 800 }, { state: 'archived', count: 200 }] }), NOW).find((h) => h.id === 'lifecycle')!
    const title = strip(i18n.t(approved.titleKey, approved.values))
    expect(title).toBe('معظم المستندات موافق عليها')
    const all = texts('ar').join(' ')
    expect(all).not.toMatch(/معتمد|اعتماد/)
  })

  it.each([
    [0, 'لا مستندات من إجمالي 9.'],
    [1, 'مستند واحد من إجمالي 9.'],
    [2, 'مستندان من إجمالي 9.'],
    [3, '3 مستندات من إجمالي 9.'],
    [11, '11 مستندًا من إجمالي 9.'],
    [100, '100 مستند من إجمالي 9.'],
  ])('agrees the Arabic "of total" note with the count %i', async (count, expected) => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    expect(i18n.t(OF_TOTAL, { count, total: '9' })).toBe(expected)
  })
})
