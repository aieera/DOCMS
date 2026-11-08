import { describe, it, expect, afterEach } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'

import { askWhen } from '../askWhen'
import { intlLocale } from '../formatters'
import arCommon from '../../../public/locales/ar/common.json'

// Every date is built from local components (no `Z`), so the assertions hold in any time zone the
// suite runs in: "the same day" means the same local calendar day.
const NOW = new Date('2026-10-27T15:00:00')

const fmt = (opts: Intl.DateTimeFormatOptions, iso: string) => {
  const locale = intlLocale()
  return new Intl.DateTimeFormat(locale, opts).format(new Date(iso))
}

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('askWhen (English)', () => {
  it('shows the time for a conversation updated on the same local day', () => {
    const iso = '2026-10-27T10:24:00'
    expect(askWhen(iso, NOW)).toBe(fmt({ hour: 'numeric', minute: '2-digit' }, iso))
    expect(askWhen(iso, NOW)).toMatch(/^10:24\sAM$/)
  })

  it('local midnight is the start of today, and the minute before it is yesterday', () => {
    const midnight = '2026-10-27T00:00:00'
    expect(askWhen(midnight, NOW)).toBe(fmt({ hour: 'numeric', minute: '2-digit' }, midnight))
    expect(askWhen('2026-10-26T23:59:59', NOW)).toBe('Yesterday')
  })

  it('the previous calendar day reads as the relative word, capitalised like the artboard', () => {
    const locale = intlLocale()
    const word = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')
    expect(word).toBe('yesterday')
    expect(askWhen('2026-10-26T09:00:00', NOW)).toBe('Yesterday')
  })

  it('yesterday is a calendar day, not 24 hours: 23:00 last night is still yesterday at 00:30', () => {
    expect(askWhen('2026-10-26T23:00:00', new Date('2026-10-27T00:30:00'))).toBe('Yesterday')
  })

  it('earlier this year shows the short month and the day', () => {
    const iso = '2026-10-22T09:00:00'
    expect(askWhen(iso, NOW)).toBe(fmt({ month: 'short', day: 'numeric' }, iso))
    expect(askWhen(iso, NOW)).toBe('Oct 22')
    expect(askWhen('2026-01-02T09:00:00', NOW)).toBe('Jan 2')
  })

  it('an earlier year adds the year', () => {
    const iso = '2025-12-31T09:00:00'
    expect(askWhen(iso, NOW)).toBe(fmt({ month: 'short', day: 'numeric', year: 'numeric' }, iso))
    expect(askWhen(iso, NOW)).toBe('Dec 31, 2025')
  })

  it('yesterday across New Year is still yesterday, not a dated label', () => {
    expect(askWhen('2025-12-31T23:00:00', new Date('2026-01-01T09:00:00'))).toBe('Yesterday')
  })

  it('an empty or unparsable timestamp reads as just now (a conversation adopted a moment ago has none yet)', () => {
    expect(askWhen('', NOW)).toBe('Just now')
    expect(askWhen('not a date', NOW)).toBe('Just now')
  })

  it('defaults `now` to the current time', () => {
    const iso = new Date().toISOString()
    expect(askWhen(iso)).toBe(fmt({ hour: 'numeric', minute: '2-digit' }, iso))
    expect(askWhen('')).toBe('Just now')
  })
})

describe('askWhen (Arabic)', () => {
  it('reads yesterday as أمس and keeps Latin digits in the time and the dates', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })

    expect(askWhen('2026-10-26T09:00:00', NOW)).toBe('أمس')

    const time = askWhen('2026-10-27T10:24:00', NOW)
    const sameYear = askWhen('2026-10-22T09:00:00', NOW)
    const otherYear = askWhen('2025-12-31T09:00:00', NOW)
    expect(time).toBe(fmt({ hour: 'numeric', minute: '2-digit' }, '2026-10-27T10:24:00'))
    expect(sameYear).toBe(fmt({ month: 'short', day: 'numeric' }, '2026-10-22T09:00:00'))
    expect(otherYear).toContain('2025')
    for (const text of ['أمس', time, sameYear, otherYear]) expect(text).not.toMatch(/[٠-٩]/)
  })

  it('an empty timestamp reads as الآن', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    expect(askWhen('', NOW)).toBe('الآن')
  })
})
