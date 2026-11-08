// A value that names a calendar day and is stored as midnight UTC (a WORM retain-until, a record's
// cutoff) must print that day. Read in the viewer's local zone it is the day before, west of UTC.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

import { setDateFormatPref } from '@/lib/dateFormatPref'
import { formatDate } from '@/lib/formatters'

const MIDNIGHT_UTC = '2027-03-05T00:00:00Z'

describe('formatDate with { utc: true }', () => {
  const was = process.env.TZ
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles' })
  afterAll(() => {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  })

  it('runs under a zone west of UTC (the test would prove nothing otherwise)', () => {
    expect(new Date(MIDNIGHT_UTC).getDate()).toBe(4)
  })

  it('prints the day the value names, not the local one', () => {
    expect(formatDate(MIDNIGHT_UTC, { utc: true })).toBe('Mar 5, 2027')
  })

  it('leaves the default as the local day, so a timestamp keeps reading in the viewer\'s zone', () => {
    expect(formatDate(MIDNIGHT_UTC)).toBe('Mar 4, 2027')
  })

  it('still shows an em dash for an empty or implausible value', () => {
    expect(formatDate(null, { utc: true })).toBe('—')
    expect(formatDate('', { utc: true })).toBe('—')
    expect(formatDate('0001-01-01T00:00:00Z', { utc: true })).toBe('—')
  })
})

// The numeric formats read the day the same way (PF-22): a retention date must not move a day for a
// user who opts in.
describe('formatDate with { utc: true } under the dmy and iso formats', () => {
  const was = process.env.TZ
  beforeAll(() => { process.env.TZ = 'America/Los_Angeles' })
  afterAll(() => {
    setDateFormatPref('auto')
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  })

  it('prints the day the value names, not the local one', () => {
    setDateFormatPref('dmy')
    expect(formatDate(MIDNIGHT_UTC, { utc: true })).toBe('\u206605/03/2027\u2069')
    setDateFormatPref('iso')
    expect(formatDate(MIDNIGHT_UTC, { utc: true })).toBe('\u20662027-03-05\u2069')
  })

  it('leaves the default as the local day', () => {
    setDateFormatPref('dmy')
    expect(formatDate(MIDNIGHT_UTC)).toBe('\u206604/03/2027\u2069')
    setDateFormatPref('iso')
    expect(formatDate(MIDNIGHT_UTC)).toBe('\u20662027-03-04\u2069')
  })
})
