// Builders shared by the Reports Overview logic tests: a month series like `monthSeries` returns
// (midnight UTC on the 1st, a short English label), and a hand-made `ReportsOverview`.
import type { Point } from '@/components/dashboard/metrics'
import type { Workspace } from '@/types/api'
import { computeHighlights, type Highlight, type HighlightInput } from '../highlights'
import type { ReportsOverview } from '../useReportsOverview'

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** One point per value, the last in `endMonth` ("2026-10"), one month apart, oldest first. */
export function monthPoints(endMonth: string, values: number[]): Point[] {
  const [y, m] = endMonth.split('-').map(Number)
  return values.map((value, i) => {
    const start = new Date(Date.UTC(y, m - 1 - (values.length - 1 - i), 1))
    return { label: SHORT[start.getUTCMonth()], iso: start.toISOString(), value }
  })
}

export function workspace(over: Partial<Workspace> & { id: string; name: string }): Workspace {
  return { document_count: 0, member_count: 1, created_at: '2026-01-01T00:00:00Z', ...over }
}

/** A loaded overview with nothing in it; tests override the parts they care about. */
export function overviewOf(over: Partial<ReportsOverview> = {}): ReportsOverview {
  return {
    range: '12m',
    activity: [],
    lifecycle: [],
    lifecycleTotal: 0,
    fileTypes: [],
    fileTypesTotal: 0,
    contributors: [],
    contributorsTotal: 0,
    workspaces: [],
    kpis: { documents: 0, workspaces: 0, shared: 0, private: 0, drafts: 0, inReview: 0 },
    loading: { facets: false, workspaces: false },
    error: { facets: false, workspaces: false },
    unavailable: false,
    refetchFacets: () => {},
    refetchWorkspaces: () => {},
    ...over,
  }
}

/** The clock the highlight tests read: October 2026, so a 12-month series is Nov 2025 to Oct 2026. */
export const NOW = new Date('2026-10-15T12:00:00Z')

/** A highlight input with nothing in it (a tenant with nothing yet); tests set the parts they need. */
export const hlInput = (over: Partial<HighlightInput> = {}): HighlightInput => ({
  range: '12m',
  activity: [],
  lifecycle: [],
  workspaces: [],
  ...over,
})

/** A 12-month series ending October 2026 (Nov 2025 to Oct 2026): `put` sets months by index, 0 = Nov 2025. */
export function year(put: Record<number, number>) {
  return monthPoints('2026-10', Array.from({ length: 12 }, (_, i) => put[i] ?? 0))
}

/** A 6-month series ending October 2026 (May to Oct, one year). */
export function half(put: Record<number, number>) {
  return monthPoints('2026-10', Array.from({ length: 6 }, (_, i) => put[i] ?? 0))
}

/** The first highlight of one row for an input, or undefined. */
export const hlRow = (id: Highlight['id'], over: Partial<HighlightInput>) =>
  computeHighlights(hlInput(over), NOW).find((h) => h.id === id)
