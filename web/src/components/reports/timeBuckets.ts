import { formatDate, intlLocale } from '@/lib/formatters'

/**
 * The report builder's time dimensions (pkg/analytics/registry.go): `created_month` is
 * to_char(…, 'YYYY-MM'), `created_day` is to_char(…, 'YYYY-MM-DD'), both of a UTC timestamp.
 */
export type Grain = 'month' | 'day'

const GRAIN: Record<string, Grain> = { created_month: 'month', created_day: 'day' }

export function timeGrain(dimension: string | undefined): Grain | null {
  return (dimension && GRAIN[dimension]) || null
}

const MONTH_RE = /^(\d{4})-(\d{2})$/
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** The bucket's start as a UTC date, or null for a value that is not one of `grain`'s keys. */
function bucketStart(key: string, grain: Grain): Date | null {
  const m = (grain === 'month' ? MONTH_RE : DAY_RE).exec(key)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, grain === 'day' ? Number(m[3]) : 1))
  return Number.isFinite(d.getTime()) ? d : null
}

const pad = (n: number) => String(n).padStart(2, '0')
function bucketKey(d: Date, grain: Grain): string {
  const month = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
  return grain === 'month' ? month : `${month}-${pad(d.getUTCDate())}`
}

function nextBucket(d: Date, grain: Grain): Date {
  return grain === 'month'
    ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1))
}

// One formatter per locale; the locale is read per call so a language switch is followed.
const monthFmts = new Map<string, Intl.DateTimeFormat>()

/** A bucket as people read it (QA #11): "Sep 2026" for a month, a date for a day. */
export function formatBucket(key: string, grain: Grain): string {
  const start = bucketStart(key, grain)
  if (!start) return key
  if (grain === 'day') return formatDate(start, { utc: true })
  const locale = intlLocale()
  let f = monthFmts.get(locale)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })
    monthFmts.set(locale, f)
  }
  return f.format(start)
}

/** More buckets than this between the first and the last is not a series worth filling. */
const MAX_FILLED = 400

export interface SeriesPoint { key: string; value: number }

/**
 * A time dimension's points in time order, with every empty bucket between the first and the last
 * filled with 0 (QA #11: the line chart joined distant months straight over the empty ones). The
 * service orders rows by the measure, so the order is restored here. A `truncated` result (the row
 * limit may have cut it) is only sorted: a bucket missing there is unknown, not 0. Values that are
 * not buckets of the grain (the empty bucket) keep their place at the end.
 */
export function chronologicalSeries(
  points: SeriesPoint[],
  grain: Grain,
  { truncated }: { truncated: boolean },
): SeriesPoint[] {
  const dated: Array<SeriesPoint & { at: Date }> = []
  const rest: SeriesPoint[] = []
  for (const p of points) {
    const at = bucketStart(p.key, grain)
    if (at) dated.push({ ...p, at })
    else rest.push(p)
  }
  dated.sort((a, b) => a.at.getTime() - b.at.getTime())
  const sorted = dated.map(({ key, value }) => ({ key, value }))
  if (truncated || dated.length < 2) return [...sorted, ...rest]

  const byKey = new Map(sorted.map((p) => [p.key, p.value]))
  const filled: SeriesPoint[] = []
  const last = dated[dated.length - 1].at.getTime()
  for (let d = dated[0].at; d.getTime() <= last; d = nextBucket(d, grain)) {
    if (filled.length > MAX_FILLED) return [...sorted, ...rest]
    const key = bucketKey(d, grain)
    filled.push({ key, value: byKey.get(key) ?? 0 })
  }
  return [...filled, ...rest]
}
