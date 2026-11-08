// A clause is either approved or still a draft. The service stamps `approved_at` when an admin or
// owner approves it (ADR 0104) and clears it on revoke, so that one field is the whole state.
// "In review" is not offered: the service has no such state yet (backlog row BB-507), and a
// status the library cannot produce would be a filter that always shows nothing.
import type { Clause } from '@/api/clauses'
import type { DotTone } from '@/lib/tones'

export const CLAUSE_STATUSES = ['approved', 'draft'] as const

export type ClauseStatus = (typeof CLAUSE_STATUSES)[number]

export function clauseStatusOf(c: Pick<Clause, 'approved_at'>): ClauseStatus {
  return c.approved_at ? 'approved' : 'draft'
}

/** The status dot colours: the one place that decides them, for the badge, the filter and the legend. */
export const CLAUSE_STATUS_TONE: Record<ClauseStatus, DotTone> = {
  approved: 'chart-2',
  draft: 'muted',
}
