import { afterEach, describe, it, expect } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'
import { setDateFormatPref } from '@/lib/dateFormatPref'
import {
  formatDate,
  formatDateTime,
  formatDayMonth,
  formatFileSize,
  formatNumber,
  formatPercent,
  formatUsd,
  intlLocale,
  lifecycleStateLabel,
  notificationTypeLabel,
} from '@/lib/formatters'
import arCommon from '../../../public/locales/ar/common.json'

describe('formatFileSize', () => {
  it('formats numeric byte counts', () => {
    expect(formatFileSize(0)).toBe('0\u00A0B')
    expect(formatFileSize(15907)).toBe('\u206615.5\u00A0KB\u2069')
    expect(formatFileSize(5_500_000)).toBe('\u20665.2\u00A0MB\u2069')
  })

  it('coerces numeric strings (API serialises int64 as string)', () => {
    expect(formatFileSize('15907')).toBe('\u206615.5\u00A0KB\u2069')
    expect(formatFileSize('0')).toBe('0\u00A0B')
  })

  it('em-dashes null/undefined/garbage', () => {
    expect(formatFileSize(null)).toBe('—')
    expect(formatFileSize(undefined)).toBe('—')
    expect(formatFileSize('not-a-number' as unknown as string)).toBe('—')
    expect(formatFileSize(-5)).toBe('—')
  })
})

describe('notificationTypeLabel', () => {
  it('never renders a raw dms.{domain}.{action} event code', () => {
    expect(notificationTypeLabel('document.uploaded')).toBe('Document uploaded')
    expect(notificationTypeLabel('document.shared')).toBe('Document shared with you')
    expect(notificationTypeLabel('signature.requested')).toBe('Signature requested')
  })

  it('uses the explicit label where the derived one reads badly', () => {
    expect(notificationTypeLabel('document.version_uploaded')).toBe('New version uploaded')
    expect(notificationTypeLabel('comment.mention')).toBe('Mentioned in a comment')
  })

  it('collapses digest rows to one label', () => {
    expect(notificationTypeLabel('digest.document')).toBe('Digest')
  })

  it('still humanises an unknown domain rather than leaking the code', () => {
    expect(notificationTypeLabel('quota.exceeded')).toBe('Quota exceeded')
    expect(notificationTypeLabel(undefined)).toBe('Notification')
  })
})

describe('formatUsd', () => {
  it('scales precision to magnitude instead of padding zeros', () => {
    // The bug: sub-cent spend rendered as "$0.00230".
    expect(formatUsd(0.0023)).toBe('$0.0023')
    expect(formatUsd(0.002)).toBe('$0.002')
    expect(formatUsd(0.0234)).toBe('$0.023')
    expect(formatUsd(12.5)).toBe('$12.50')
  })

  it('does not claim a spend of exactly zero for dust', () => {
    expect(formatUsd(0.00001)).toBe('< $0.0001')
    expect(formatUsd(0)).toBe('—')
    expect(formatUsd(null)).toBe('—')
  })
})

describe('intlLocale', () => {
  it('follows the UI language and pins Latin digits', () => {
    expect(intlLocale()).toBe('en-u-nu-latn')
  })
})

describe('formatNumber', () => {
  it('groups digits for the locale', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(-42)).toBe('-42')
  })

  it('passes options through and does not mix up formatters built with different ones', () => {
    expect(formatNumber(1234.5678, { maximumFractionDigits: 1 })).toBe('1,234.6')
    expect(formatNumber(1234.5678, { maximumFractionDigits: 3 })).toBe('1,234.568')
    expect(formatNumber(0.5, { style: 'percent' })).toBe('50%')
    expect(formatNumber(0.5)).toBe('0.5')
  })

  it('shows an em dash for anything that is not a finite number', () => {
    expect(formatNumber(NaN)).toBe('—')
    expect(formatNumber(Infinity)).toBe('—')
    expect(formatNumber(-Infinity)).toBe('—')
  })
})

// The gateway serialises int64 counts as JSON strings while the TS types say
// number, so a count reaches the formatter as "12" as often as 12.
describe('formatNumber with numeric strings', () => {
  it('formats a numeric string like the number', () => {
    expect(formatNumber('12')).toBe('12')
    expect(formatNumber('1234567')).toBe('1,234,567')
    expect(formatNumber('0')).toBe('0')
    expect(formatNumber('1234.5678', { maximumFractionDigits: 1 })).toBe('1,234.6')
  })

  it('shows an em dash for a string that is not a finite number', () => {
    expect(formatNumber('abc')).toBe('—')
    expect(formatNumber('12px')).toBe('—')
    expect(formatNumber('Infinity')).toBe('—')
    // An empty or blank field is not a zero.
    expect(formatNumber('')).toBe('—')
    expect(formatNumber('   ')).toBe('—')
  })
})

describe('formatPercent with numeric strings', () => {
  it('formats a numeric string ratio like the number', () => {
    expect(formatPercent('0.256')).toBe('26%')
    expect(formatPercent('0.256', 1)).toBe('25.6%')
  })

  it('shows an em dash for a string that is not a finite ratio', () => {
    expect(formatPercent('abc')).toBe('—')
    expect(formatPercent('')).toBe('—')
  })
})

describe('formatPercent', () => {
  it('rounds a ratio to whole percent by default', () => {
    expect(formatPercent(0.256)).toBe('26%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(1)).toBe('100%')
  })

  it('shows exactly `digits` fraction digits', () => {
    expect(formatPercent(0.256, 1)).toBe('25.6%')
    expect(formatPercent(0.25, 1)).toBe('25.0%')
    expect(formatPercent(0.25, 0)).toBe('25%')
  })

  it('shows an em dash for anything that is not a finite ratio', () => {
    expect(formatPercent(NaN)).toBe('—')
    expect(formatPercent(Infinity)).toBe('—')
  })
})

// The requirement is Arabic words with ordinary numerals: no Arabic-Indic
// digits in numbers, whatever the UI language.
describe('number formatting under Arabic', () => {
  async function underArabic(run: () => void) {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      run()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  }

  it('keeps Latin digits and the shared grouping', async () => {
    await underArabic(() => {
      expect(intlLocale()).toBe('ar-u-nu-latn')
      expect(formatNumber(1234567)).not.toMatch(/[٠-٩]/)
      expect(formatNumber(1234567)).toBe('1,234,567')
    })
  })

  it('keeps Latin digits in percentages', async () => {
    await underArabic(() => {
      expect(formatPercent(0.256)).not.toMatch(/[٠-٩]/)
      expect(formatPercent(0.256)).toMatch(/^26\D*$/)
    })
  })

  it('formats again in English once the language returns', async () => {
    await underArabic(() => { formatNumber(1) })
    expect(intlLocale()).toBe('en-u-nu-latn')
    expect(formatPercent(0.256, 1)).toBe('25.6%')
  })
})

describe('formatDayMonth', () => {
  it('shows the short month and the day, without a year', () => {
    expect(formatDayMonth('2026-10-27T10:00:00')).toBe('Oct 27')
    expect(formatDayMonth(new Date(2026, 10, 3, 12, 0))).toBe('Nov 3')
  })

  it('shows an em dash for a missing, blank, invalid or zero-value date', () => {
    expect(formatDayMonth(null)).toBe('—')
    expect(formatDayMonth(undefined)).toBe('—')
    expect(formatDayMonth('')).toBe('—')
    expect(formatDayMonth('nope')).toBe('—')
    expect(formatDayMonth('0001-01-01T00:00:00Z')).toBe('—')
  })

  it('follows the UI language and keeps Latin digits', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      const out = formatDayMonth('2026-10-27T10:00:00')
      expect(out).not.toBe('Oct 27')
      expect(out).toMatch(/27/)
      expect(out).not.toMatch(/[٠-٩]/)
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
    expect(formatDayMonth('2026-10-27T10:00:00')).toBe('Oct 27')
  })
})

describe('lifecycleStateLabel', () => {
  it('reads active as Approved, from either wire shape', () => {
    expect(lifecycleStateLabel('active')).toBe('Approved')
    expect(lifecycleStateLabel('LIFECYCLE_STATE_ACTIVE')).toBe('Approved')
  })

  it('shows a dash for a missing or unspecified state', () => {
    expect(lifecycleStateLabel(null)).toBe('\u2014')
    expect(lifecycleStateLabel('LIFECYCLE_STATE_UNSPECIFIED')).toBe('\u2014')
  })

  it('follows the language: Arabic says موافق عليه, never معتمد', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      expect(lifecycleStateLabel('LIFECYCLE_STATE_ACTIVE')).toBe('موافق عليه')
      expect(lifecycleStateLabel('in_review')).toBe('قيد المراجعة')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})

// The per-device date format (Preferences). `auto` is the long-standing output; dmy and iso are
// numeric, in Latin digits, and wrapped LRI...PDI so they keep their order inside an RTL sentence.
describe('formatDate and formatDateTime with a date format', () => {
  const afternoon = new Date(2026, 9, 27, 14, 5)
  afterEach(() => {
    setDateFormatPref('auto')
  })

  it('leaves the automatic output as it was', () => {
    expect(formatDate(afternoon)).toBe('Oct 27, 2026')
    expect(formatDateTime(afternoon)).toBe('Oct 27, 2026, 2:05 PM')
  })

  it('prints day/month/year for dmy, and year-month-day for iso', () => {
    setDateFormatPref('dmy')
    expect(formatDate(afternoon)).toBe('\u206627/10/2026\u2069')
    setDateFormatPref('iso')
    expect(formatDate(afternoon)).toBe('\u20662026-10-27\u2069')
  })

  it('adds a 24-hour time inside the same isolate for a date-time, midnight as 00', () => {
    setDateFormatPref('dmy')
    expect(formatDateTime(afternoon)).toBe('\u206627/10/2026 14:05\u2069')
    setDateFormatPref('iso')
    expect(formatDateTime(afternoon)).toBe('\u20662026-10-27 14:05\u2069')
    expect(formatDateTime(new Date(2026, 9, 27, 0, 5))).toBe('\u20662026-10-27 00:05\u2069')
  })

  it('reads a timestamp string the way the automatic format does', () => {
    setDateFormatPref('iso')
    expect(formatDate('2026-10-27T10:00:00')).toBe('\u20662026-10-27\u2069')
  })

  it('is the same under Arabic: Latin digits, the same order', async () => {
    setDateFormatPref('dmy')
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      expect(formatDate(afternoon)).toBe('\u206627/10/2026\u2069')
      expect(formatDateTime(afternoon)).toBe('\u206627/10/2026 14:05\u2069')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('still shows an em dash for a missing or implausible value', () => {
    setDateFormatPref('dmy')
    expect(formatDate(null)).toBe('—')
    expect(formatDate('nope')).toBe('—')
    expect(formatDateTime('0001-01-01T00:00:00Z')).toBe('—')
  })
})
