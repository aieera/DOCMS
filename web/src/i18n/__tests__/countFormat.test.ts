import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import i18n from 'i18next'
import arCommon from '../../../public/locales/ar/common.json'

// The count convention (spec SP1 section 9.7: numbers only via formatNumber).
// A plural key interpolates its count as `{{count, number}}`: the `number`
// formatter is registered to go through formatNumber (src/i18n/number-format.ts),
// so a count of 1234 reads "1,234" in either language, in Latin digits, while
// the plural FORM is still chosen from the numeric count.
beforeAll(() => {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
})
afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('grouped counts in English', () => {
  it.each([
    ['selection.count', 1234, '1,234 selected'],
    ['selection.count', 1, '1 selected'],
    ['filters.n_items', 1234, '1,234 items'],
    ['filters.n_items', 1, '1 item'],
    ['filters.n_items', 0, '0 items'],
    ['palette.doc_count', 1234567, '1,234,567 documents'],
    ['palette.doc_count', 1, '1 document'],
  ])('%s with %i -> %j', (key, count, expected) => {
    expect(i18n.t(key, { count })).toBe(expected)
  })
})

describe('grouped counts in Arabic', () => {
  async function inArabic() {
    await i18n.changeLanguage('ar')
  }

  it.each([
    // The plural form comes from the numeric count: 1234 % 100 = 34 is "many",
    // 1003 is "few", 1000 is "other".
    ['filters.n_items', 1234, '1,234 عنصرًا'],
    ['filters.n_items', 1003, '1,003 عناصر'],
    ['filters.n_items', 1000, '1,000 عنصر'],
    ['selection.count', 1234, '1,234 عنصرًا محدَّدًا'],
    ['palette.doc_count', 1234, '1,234 مستندًا'],
  ])('%s with %i -> %j', async (key, count, expected) => {
    await inArabic()
    expect(i18n.t(key, { count })).toBe(expected)
  })

  it('keeps the forms that carry no digits', async () => {
    await inArabic()
    expect(i18n.t('filters.n_items', { count: 1 })).toBe('عنصر واحد')
    expect(i18n.t('filters.n_items', { count: 2 })).toBe('عنصران')
  })

  it('never renders Arabic-Indic digits, even for a region-tagged locale where the stock number formatter would', async () => {
    // Intl.NumberFormat('ar-SA') prints ١٬٢٣٤; the detector can hand i18n 'ar-SA'.
    await i18n.changeLanguage('ar-SA')
    for (const key of ['filters.n_items', 'selection.count', 'palette.doc_count']) {
      const text = i18n.t(key, { count: 1234 })
      expect(text).toMatch(/1,234/)
      expect(text).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/)
    }
  })
})
