// getCollator hands back one Intl.Collator per locale: building one costs more than
// the comparison it serves, and a sort calls it from inside the comparator's setup.
import { afterEach, describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../public/locales/ar/common.json'
import { getCollator } from '../collator'

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en')
  })
})

describe('getCollator', () => {
  it('returns the same collator for the same locale', () => {
    expect(getCollator('en-u-nu-latn')).toBe(getCollator('en-u-nu-latn'))
  })

  it('returns a different collator for another locale', () => {
    expect(getCollator('en-u-nu-latn')).not.toBe(getCollator('ar-u-nu-latn'))
  })

  it('defaults to the UI language, and follows it when it changes', async () => {
    const en = getCollator()
    expect(en.resolvedOptions().locale).toMatch(/^en/)
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    const ar = getCollator()
    expect(ar.resolvedOptions().locale).toMatch(/^ar/)
    expect(ar).not.toBe(en)
  })

  it('collates accented Latin letters with their base letters', () => {
    const sorted = ['Zoe', 'Émile', 'Ada', 'Eve'].sort(getCollator('en-u-nu-latn').compare)
    expect(sorted).toEqual(['Ada', 'Émile', 'Eve', 'Zoe'])
  })

  it('returns the same collator for the same locale and options, however the object is built', () => {
    const a = getCollator('en-u-nu-latn', { numeric: true, sensitivity: 'base' })
    expect(getCollator('en-u-nu-latn', { numeric: true, sensitivity: 'base' })).toBe(a)
  })

  it('keeps collators with different options (or none) apart', () => {
    const plain = getCollator('en-u-nu-latn')
    const numeric = getCollator('en-u-nu-latn', { numeric: true })
    expect(numeric).not.toBe(plain)
    expect(numeric).not.toBe(getCollator('en-u-nu-latn', { numeric: true, sensitivity: 'base' }))
  })

  it('applies the options: numeric orders 2 before 10, base sensitivity ignores case', () => {
    const c = getCollator('en-u-nu-latn', { numeric: true, sensitivity: 'base' })
    expect(c.compare('b2', 'b10')).toBeLessThan(0)
    expect(c.compare('a', 'A')).toBe(0)
    expect(getCollator('en-u-nu-latn').compare('b2', 'b10')).toBeGreaterThan(0)
  })
})
