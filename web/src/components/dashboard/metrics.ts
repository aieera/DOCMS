import type { FacetBucket } from '@/types/api'
import type { Task } from '@/api/tasks'
import { intlLocale } from '@/lib/formatters'

export interface Point { label: string; iso: string; value: number }
export interface Slice { key: string; label: string; value: number; share: number }

// timeZone: 'UTC' is required — backend buckets are midnight UTC on the
// 1st, and without it any viewer west of UTC (all of the Americas) sees
// the instant roll back to the previous local day, mislabelling every
// bar one month early.
//
// The locale is intlLocale() (the UI language, Latin digits), read per call:
// a formatter built once at import would keep the language the page loaded
// in. Constructing one is expensive, so keep one per locale.
const monthFmts = new Map<string, Intl.DateTimeFormat>()
function monthLabel(d: Date): string {
  const locale = intlLocale()
  let f = monthFmts.get(locale)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
    monthFmts.set(locale, f)
  }
  return f.format(d)
}

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`

const monthYearFmts = new Map<string, Intl.DateTimeFormat>()
/**
 * A point's month with its year, "Sep 2026" (QA #15): what the busiest month and the window's ends
 * are named by, since a 12-month window spans two years. Read from the point's `iso`, in the UI
 * language, UTC like `monthLabel`.
 */
export function monthYearLabel(iso: string): string {
  const locale = intlLocale()
  let f = monthYearFmts.get(locale)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })
    monthYearFmts.set(locale, f)
  }
  return f.format(new Date(iso))
}

/**
 * Turns the `created_at` date_histogram facet into the last `months`
 * calendar months, ending with the month containing `now`.
 *
 * The backend pins the interval to calendar month and sets
 * `min_doc_count: 1` (search/internal/opensearch/facets.go), so a month
 * with no documents is OMITTED from the response rather than returned
 * as 0. Plotting the raw buckets therefore drew a lone dot when only one
 * month had documents, and joined distant months with a straight line
 * that hid the empty months between them. The histogram covers every
 * document the viewer can read, so an absent month genuinely means zero:
 * fill it. Buckets outside the window are dropped, which also discards
 * the Go zero-value `0001-01-01` bucket that documents indexed without a
 * `created_at` land in.
 *
 * Returns [] when no month in the window has documents, so callers can
 * show their empty state instead of a flat line at zero.
 */
export function monthSeries(
  buckets: FacetBucket[] | undefined,
  months = 12,
  now: Date = new Date(),
): Point[] {
  const counts = new Map<string, number>()
  for (const b of buckets ?? []) {
    const start = new Date(b.value)
    if (!Number.isFinite(start.getTime())) continue
    const key = monthKey(start)
    counts.set(key, (counts.get(key) ?? 0) + b.count)
  }

  const points: Point[] = []
  for (let back = months - 1; back >= 0; back--) {
    // Date.UTC rolls a negative month back into the previous year.
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
    points.push({
      label: monthLabel(start),
      iso: start.toISOString(),
      value: counts.get(monthKey(start)) ?? 0,
    })
  }
  return points.some((p) => p.value > 0) ? points : []
}

/**
 * The catalogue key for what every facet widget says when the facets are
 * unavailable — the search service dropped the aggregations (see
 * useDashboardMetrics `isUnavailable`). Never an empty-state "No … yet"
 * claim. A key, not copy: this module stays presentation-free and the
 * widgets translate it.
 */
export const FACETS_UNAVAILABLE_KEY = 'dashboard.widgets.facets_unavailable'

/**
 * The documents the workspaces hold: the sum of their `document_count`, which is
 * Postgres-authoritative (unlike the search index, which lags ingestion).
 *
 * `document_count` is a proto3 int64, which the gateway's protojson marshaller emits as a
 * JSON STRING ("4"); types/api.ts says `number`, and it lies. A bare `+` concatenated
 * "0"+"4"+"12" into "0412", so each count is coerced. A missing count counts as 0. If any
 * count is not a finite number the total is `undefined` (unavailable, rendered as the
 * failed tile), never a confident 0 or a NaN; so is `undefined` workspaces (not loaded).
 */
export function sumDocumentCounts(
  workspaces: ReadonlyArray<{ document_count?: number | string | null }> | undefined,
): number | undefined {
  if (!workspaces) return undefined
  const total = workspaces.reduce<number>((sum, w) => sum + Number(w.document_count ?? 0), 0)
  return Number.isFinite(total) ? total : undefined
}

/** Sum of the positive bucket counts — the documents a facet accounts for. */
export function bucketTotal(buckets: FacetBucket[] | undefined): number {
  return (buckets ?? []).reduce((sum, b) => (b.count > 0 ? sum + b.count : sum), 0)
}

/**
 * Terms-facet buckets → the top `top` labelled slices, each with its
 * share of `denominator`.
 *
 * The contract: `share = count / denominator`, where `denominator`
 * defaults to the sum of ALL positive buckets passed in — not just the
 * `top` slices returned, so a small contributor is never inflated by the
 * list being cut to 5. That default is only "share of all documents" when
 * the buckets are complete. They are NOT for `doc_type` and `author`: the
 * search service returns at most 20 buckets for those (size-20 terms
 * aggregations, search/internal/opensearch/facets.go), so a tenant with
 * more than 20 uploaders would divide by an undercount. Callers that know
 * the true document total pass it as `denominator`; it must be at least
 * the buckets' own sum or shares can exceed 1. Either way the returned
 * shares may sum to less than 1 — the remainder is the untruncated tail.
 */
export function toSlices(
  buckets: FacetBucket[] | undefined,
  label: (value: string) => string,
  top = 6,
  denominator?: number,
): Slice[] {
  if (!buckets?.length) return []
  const positive = buckets.filter((b) => b.count > 0)
  const total = denominator ?? bucketTotal(positive)
  if (!positive.length || !(total > 0)) return []
  return positive
    .slice()
    .sort((a, b) => b.count - a.count)
    .slice(0, top)
    .map((b) => ({ key: b.value, label: label(b.value), value: b.count, share: b.count / total }))
}

/** The key `withOther` gives its folded "Other" slice. */
export const OTHER_KEY = '__other'

/**
 * Keeps the first `keep` slices and folds everything else into one
 * `otherLabel` slice, so a stacked bar never needs more segment colours than
 * the palette has. Slices are expected in rank order, as `toSlices` returns
 * them. The label is passed in so this stays free of copy.
 *
 * "Everything else" is the slices past `keep` and, when `total` is given, the
 * documents the facet holds that no slice covers at all: `toSlices` cuts a
 * facet to its top N, so five slices can sit well short of the total. With a
 * `total` the result therefore closes at 100% of it. Without one it is only
 * the slices past `keep`, and a list that fits is returned untouched. A
 * `total` below the slices' own sum is inconsistent input; the sum wins.
 */
export function withOther(slices: Slice[], keep: number, otherLabel: string, total?: number): Slice[] {
  const kept = slices.slice(0, keep)
  let value: number
  let share: number
  if (total === undefined) {
    const tail = slices.slice(keep)
    if (!tail.length) return slices
    value = tail.reduce((sum, s) => sum + s.value, 0)
    share = tail.reduce((sum, s) => sum + s.share, 0)
  } else {
    const denominator = Math.max(total, slices.reduce((sum, s) => sum + s.value, 0))
    value = denominator - kept.reduce((sum, s) => sum + s.value, 0)
    if (!(value > 0)) return kept
    share = value / denominator
  }
  return [...kept, { key: OTHER_KEY, label: otherLabel, value, share }]
}

const DAY_MS = 86_400_000
const OPEN_STATUSES: ReadonlySet<Task['status']> = new Set(['open', 'in_progress'])

export function taskStats(tasks: Task[] | undefined): {
  open: number
  overdue: number
  awaitingApproval: number
  oldestWaitingDays: number | null
} {
  if (!tasks?.length) return { open: 0, overdue: 0, awaitingApproval: 0, oldestWaitingDays: null }
  const now = Date.now()
  const live = tasks.filter((t) => OPEN_STATUSES.has(t.status))
  const workflow = live.filter((t) => t.source === 'workflow')
  const oldest = workflow.reduce<number | null>((acc, t) => {
    const created = new Date(t.created_at).getTime()
    if (!Number.isFinite(created)) return acc
    return acc === null || created < acc ? created : acc
  }, null)
  return {
    open: live.length,
    overdue: live.filter((t) => t.due_at && new Date(t.due_at).getTime() < now).length,
    awaitingApproval: workflow.length,
    oldestWaitingDays: oldest === null ? null : Math.floor((now - oldest) / DAY_MS),
  }
}

/**
 * The text alternative announced for the activity chart (WCAG 1.1.1).
 * After zero-fill the first and last months are usually 0, so a
 * first-vs-last "rising/falling" reading described nothing (M4). Say the
 * total, the peak month (the first one, on a tie) and the latest month.
 */
export function trendSummary(points: Point[]): string {
  if (!points.length) return 'No documents added in the last 12 months.'
  const total = points.reduce((sum, p) => sum + p.value, 0)
  if (points.length === 1) {
    return `${total.toLocaleString()} documents added in ${points[0].label}.`
  }
  const peak = points.reduce((best, p) => (p.value > best.value ? p : best), points[0])
  const latest = points[points.length - 1]
  return `${total.toLocaleString()} documents added in the last ${points.length} months, `
    + `most in ${peak.label} (${peak.value.toLocaleString()}); `
    + `${latest.value.toLocaleString()} in ${latest.label}, the latest month.`
}
