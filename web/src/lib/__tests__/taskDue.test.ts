import { describe, it, expect, afterAll } from 'vitest'
import { act } from '@testing-library/react'
import i18n from 'i18next'

import { taskDayDiff, taskDue } from '../taskDue'
import { formatDayMonth } from '../formatters'
import arCommon from '../../../public/locales/ar/common.json'

// All dates are built from local components, so the assertions hold in any
// time zone the suite runs in (a day is a *local* calendar day).
const NOW = new Date(2026, 9, 27, 0, 1) // 27 Oct 2026, 00:01
const at = (d: number, h: number, m: number, month = 9) => new Date(2026, month, d, h, m).toISOString()

describe('taskDayDiff', () => {
  it('counts local calendar days from now to the due date', () => {
    expect(taskDayDiff(at(27, 9, 0), new Date(2026, 9, 27, 15, 0))).toBe(0)
    expect(taskDayDiff(at(28, 0, 0), new Date(2026, 9, 27, 23, 59))).toBe(1)
    expect(taskDayDiff(at(26, 23, 59), NOW)).toBe(-1)
    expect(taskDayDiff(at(3, 12, 0, 10), NOW)).toBe(7)
  })

  it('crosses month and year ends', () => {
    expect(taskDayDiff(new Date(2026, 10, 1, 8, 0).toISOString(), new Date(2026, 9, 31, 22, 0))).toBe(1)
    expect(taskDayDiff(new Date(2027, 0, 1, 8, 0).toISOString(), new Date(2026, 11, 31, 22, 0))).toBe(1)
  })
})

describe('taskDue (English)', () => {
  it('no due date', () => {
    expect(taskDue({ status: 'open' }, NOW)).toEqual({ kind: 'none', text: 'No due date' })
    expect(taskDue({ status: 'open', due_at: null }, NOW)).toEqual({ kind: 'none', text: 'No due date' })
    expect(taskDue({ status: 'open', due_at: '' }, NOW)).toEqual({ kind: 'none', text: 'No due date' })
  })

  it('treats an unparseable or zero-value due date as none', () => {
    expect(taskDue({ status: 'open', due_at: 'not a date' }, NOW).kind).toBe('none')
    expect(taskDue({ status: 'open', due_at: '0001-01-01T00:00:00Z' }, NOW).kind).toBe('none')
  })

  it('overdue when the due day is before today', () => {
    expect(taskDue({ status: 'open', due_at: at(26, 23, 59) }, NOW)).toEqual({
      kind: 'overdue',
      text: 'Overdue · Oct 26',
    })
  })

  it('a task due earlier today is Today, not overdue', () => {
    const now = new Date(2026, 9, 27, 15, 0)
    expect(taskDue({ status: 'open', due_at: at(27, 9, 0) }, now)).toEqual({ kind: 'today', text: 'Today' })
  })

  it('tomorrow starts at midnight', () => {
    const now = new Date(2026, 9, 27, 23, 59)
    expect(taskDue({ status: 'open', due_at: at(28, 0, 0) }, now)).toEqual({ kind: 'tomorrow', text: 'Tomorrow' })
  })

  it('later shows the day and month', () => {
    const due = at(3, 12, 0, 10)
    expect(taskDue({ status: 'open', due_at: due }, NOW)).toEqual({ kind: 'later', text: formatDayMonth(due) })
    expect(formatDayMonth(due)).toBe('Nov 3')
  })

  it('an in-progress task past its day is overdue', () => {
    expect(taskDue({ status: 'in_progress', due_at: at(20, 9, 0) }, NOW)).toEqual({
      kind: 'overdue',
      text: 'Overdue · Oct 20',
    })
  })

  it('done shows the completion day, even when the due date has passed', () => {
    expect(
      taskDue({ status: 'done', due_at: at(20, 9, 0), completed_at: at(25, 14, 0) }, NOW),
    ).toEqual({ kind: 'done', text: 'Done · Oct 25' })
  })

  it('done falls back to the due date when completed_at is missing, and to a dash when both are', () => {
    expect(taskDue({ status: 'done', due_at: at(20, 9, 0) }, NOW).text).toBe('Done · Oct 20')
    expect(taskDue({ status: 'done' }, NOW).text).toBe('Done · —')
  })

  // The gateway can send an unset timestamp as an empty string; that is "no completion day", not a
  // completion day of "—" in front of a due date that is known.
  it('done falls back to the due date when completed_at is an empty string', () => {
    expect(taskDue({ status: 'done', due_at: at(20, 9, 0), completed_at: '' }, NOW).text).toBe('Done · Oct 20')
    expect(taskDue({ status: 'done', completed_at: '' }, NOW).text).toBe('Done · —')
  })

  it('cancelled wins over any due date', () => {
    expect(taskDue({ status: 'cancelled', due_at: at(1, 9, 0) }, NOW)).toEqual({
      kind: 'cancelled',
      text: 'Cancelled',
    })
  })

  it('defaults now to the current time', () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    expect(taskDue({ status: 'open', due_at: tomorrow.toISOString() }).kind).toBe('tomorrow')
  })
})

describe('taskDue (Arabic)', () => {
  afterAll(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('uses Intl wording for today and tomorrow and the catalogue for overdue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const locale = 'ar-u-nu-latn'
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
    const now = new Date(2026, 9, 27, 15, 0)

    expect(taskDue({ status: 'open', due_at: at(27, 9, 0) }, now).text).toBe(rtf.format(0, 'day'))
    expect(taskDue({ status: 'open', due_at: at(28, 9, 0) }, now).text).toBe(rtf.format(1, 'day'))
    expect(taskDue({ status: 'open', due_at: at(20, 9, 0) }, now).text.startsWith('متأخرة')).toBe(true)
    expect(taskDue({ status: 'cancelled' }, now).text).toBe('ملغاة')
  })
})
