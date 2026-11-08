import { describe, it, expect, beforeAll } from 'vitest'
import i18n from 'i18next'
import arCommon from '../../../public/locales/ar/common.json'

// The generic list strings every list page reuses (spec SP1 §9.8). Pages pass
// `count`, and the plural form has to come out right in both languages:
// English has two forms, Arabic all six.
beforeAll(() => {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
})

describe('filters.* in English', () => {
  it('pluralises the item count', () => {
    expect(i18n.t('filters.n_items', { count: 1, lng: 'en' })).toBe('1 item')
    expect(i18n.t('filters.n_items', { count: 0, lng: 'en' })).toBe('0 items')
    expect(i18n.t('filters.n_items', { count: 4, lng: 'en' })).toBe('4 items')
  })

  it('has the summary and the clear button', () => {
    expect(i18n.t('filters.showing', { shown: 2, total: 4, lng: 'en' })).toBe('Showing 2 of 4')
    expect(i18n.t('filters.clear', { lng: 'en' })).toBe('Clear filters')
  })
})

describe('filters.* in Arabic', () => {
  it.each([
    [0, '0 عنصر'],
    [1, 'عنصر واحد'],
    [2, 'عنصران'],
    [3, '3 عناصر'],
    [10, '10 عناصر'],
    [11, '11 عنصرًا'],
    [99, '99 عنصرًا'],
    [100, '100 عنصر'],
  ])('uses the right plural form for %i', (count, expected) => {
    expect(i18n.t('filters.n_items', { count, lng: 'ar' })).toBe(expected)
  })

  it('has the summary and the clear button', () => {
    expect(i18n.t('filters.showing', { shown: 2, total: 4, lng: 'ar' })).toBe('عرض 2 من 4')
    expect(i18n.t('filters.clear', { lng: 'ar' })).toBe('مسح عوامل التصفية')
  })
})
