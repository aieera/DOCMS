import { monthYearLabel, type Point } from '@/components/dashboard/metrics'

/** The Overview's range: the last twelve or six months, or the year to date. */
export type ReportRange = '12m' | '6m' | 'ytd'

const RANGES: readonly unknown[] = ['12m', '6m', 'ytd']

/** A `?range=` value as a range; anything that is not one of the three (absent, mistyped) is 12m. */
export function parseReportRange(v: unknown): ReportRange {
  return RANGES.includes(v) ? (v as ReportRange) : '12m'
}

/**
 * The part of the 12-month series a range selects. The series ends with the month containing `now`
 * (`monthSeries`), so the last N points are the last N months: 6m is the last six, and the year to
 * date is January through this month, `UTC month index + 1` points. UTC like the series itself, so a
 * viewer west of UTC on the 31st does not read last month's range. A series shorter than the range
 * asks for comes back whole.
 */
export function sliceRange(points: Point[], range: ReportRange, now: Date = new Date()): Point[] {
  if (range === '6m') return points.slice(-6)
  if (range === 'ytd') return points.slice(-(now.getUTCMonth() + 1))
  return points
}

const MARGIN = /^[\s‎‏؜]+|[\s‎‏؜]+$/g

/** A point's "May 2026" without the "2026" (and the space it leaves). */
function withoutYear(iso: string): string {
  const year = String(new Date(iso).getUTCFullYear())
  return monthYearLabel(iso).replace(year, '').replace(MARGIN, '')
}

/**
 * Names the months a series covers: "May – Oct 2026", or "Nov 2025 – Oct 2026" across a year
 * boundary, or "Oct 2026" for one month, and "" for none. Built on `monthYearLabel` (QA #15), so it
 * follows the UI language with Latin digits; the first month drops its year when both ends share one.
 */
export function rangeLabel(points: Point[]): string {
  if (!points.length) return ''
  const first = points[0]
  const last = points[points.length - 1]
  const to = monthYearLabel(last.iso)
  if (first.iso === last.iso) return to
  const sameYear = new Date(first.iso).getUTCFullYear() === new Date(last.iso).getUTCFullYear()
  return `${sameYear ? withoutYear(first.iso) : monthYearLabel(first.iso)} – ${to}`
}
