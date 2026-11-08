// Where a clause is used and how far each use drifts from it (ADR 0104 phase 4). The detail's meta
// line and its "Used in" section both call this, so they share one request through the query key.
import { useQuery } from '@tanstack/react-query'

import { getClauseVariations } from '@/api/clauses'

/** The key the clause's usage is cached under, for a change that makes it stale (a new wording). */
export const clauseVariationsKey = (clauseId: string) => ['clause-variations', clauseId] as const

export function useClauseVariations(clauseId: string) {
  return useQuery({
    queryKey: clauseVariationsKey(clauseId),
    // The section reports a failed read itself, once, so the client's generic toast stays quiet (PF-17).
    queryFn: () => getClauseVariations(clauseId, { suppressErrorToast: true }),
  })
}
