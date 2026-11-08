import { withOther, type Slice } from '@/components/dashboard/metrics'
import type { Workspace } from '@/types/api'
import type { ReportsOverview } from './useReportsOverview'

/** What the Breakdown card can split the library by. */
export type BreakdownGroup = 'workspace' | 'type' | 'contributor'

/** Rows named before the rest fold into "Other": eight workspaces, five types or contributors. */
const KEEP: Record<BreakdownGroup, number> = { workspace: 8, type: 5, contributor: 5 }

/** The documents a count stands for: a finite, positive number, else none. */
const docs = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * The workspaces that hold documents, largest first, each with its share of the library, and the
 * library's total. `document_count` is an int64, a string on the wire, so it is coerced; a count
 * that is not a number is no documents, and a workspace with none has no row.
 */
export function workspaceSlices(workspaces: Workspace[]): { slices: Slice[]; total: number } {
  const counted = workspaces
    .map((w) => ({ w, n: docs(w.document_count) }))
    .filter(({ n }) => n > 0)
    .sort((a, b) => b.n - a.n)
  const total = counted.reduce((sum, { n }) => sum + n, 0)
  return { slices: counted.map(({ w, n }) => ({ key: w.id, label: w.name, value: n, share: n / total })), total }
}

/** Where one group's figures come from, and what it can say about them. */
export type BreakdownSource = {
  loading: boolean
  error: boolean
  /** The search service stripped the facets: not "no documents". */
  unavailable: boolean
  retry: () => void
}

/** The workspace group reads the workspaces list; the other two read the search index's facets. */
export function sourceOf(group: BreakdownGroup, o: ReportsOverview): BreakdownSource {
  return group === 'workspace'
    ? { loading: o.loading.workspaces, error: o.error.workspaces, unavailable: false, retry: o.refetchWorkspaces }
    : { loading: o.loading.facets, error: o.error.facets, unavailable: o.unavailable, retry: o.refetchFacets }
}

/**
 * The rows of one group and the documents it accounts for. The rows close at that total: whatever
 * the named rows leave out (a workspace past the eighth, a type past the fifth, documents the
 * facet's top buckets do not reach) is one "Other" row, so the shares add up to the whole and the
 * card's "Share of the N documents" is that group's own N. A group with no documents has no rows.
 */
export function breakdownOf(group: BreakdownGroup, o: ReportsOverview, otherLabel: string): { rows: Slice[]; total: number } {
  if (group === 'workspace') {
    const { slices, total } = workspaceSlices(o.workspaces)
    return { rows: withOther(slices, KEEP.workspace, otherLabel, total), total }
  }
  const slices = group === 'type' ? o.fileTypes : o.contributors
  const total = group === 'type' ? o.fileTypesTotal : o.contributorsTotal
  const rows = withOther(slices, KEEP[group], otherLabel, total)
  return { rows, total: rows.length ? Math.max(total, slices.reduce((sum, s) => sum + s.value, 0)) : 0 }
}
