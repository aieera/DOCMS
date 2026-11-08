// The library's filtering and counting, as pure functions over the clauses already loaded. The
// page and the filter nav both read these, so a count in the nav is the number of loaded rows the
// click will show (the nav counts ignore q and status on purpose: see `navCounts`). In a capped
// library the click can show more: the service answers the filter, and a note under the list says so.
import type { Clause } from '@/api/clauses'
import { getCollator } from '@/lib/collator'
import { clauseStatusOf, type ClauseStatus } from './clauseStatus'

/** The jurisdiction filter value for clauses that have none. Never shown, never a real code. */
export const NO_JURISDICTION = '__none__'

export type ClauseFilter = {
  q?: string
  jurisdiction?: string
  tag?: string
  category?: string
  status?: ClauseStatus
}

export type NavCount = { value: string; count: number }

// The service sends `[]` and `""` for nothing, but a nil Go slice marshals to null, so read both
// defensively. Read trimmed as well: older saves kept these as typed, the service does not trim and
// the URL filter does, so "US " and "US" are one value here, in the matching and in the nav.
export const jurisdictionOf = (c: Clause): string => (c.jurisdiction ?? '').trim()
export const tagsOf = (c: Clause): string[] => (c.tags ?? []).map((tag) => tag.trim())

function matchesQuery(c: Clause, needle: string): boolean {
  return (
    c.name.toLowerCase().includes(needle) ||
    c.body_text.toLowerCase().includes(needle) ||
    jurisdictionOf(c).toLowerCase().includes(needle) ||
    tagsOf(c).some((tag) => tag.toLowerCase().includes(needle))
  )
}

/**
 * The clauses that pass every filter that is set (AND), in their input order. `q` is a
 * case-insensitive substring over name, body, jurisdiction and tags (surrounding spaces ignored);
 * the others are exact, so `US` does not match `US-CA`. `NO_JURISDICTION` matches an empty one.
 */
export function matchClauses(clauses: Clause[], f: ClauseFilter): Clause[] {
  const needle = f.q?.trim().toLowerCase() ?? ''
  return clauses.filter((c) => {
    if (needle && !matchesQuery(c, needle)) return false
    if (f.jurisdiction !== undefined) {
      const j = jurisdictionOf(c)
      if (f.jurisdiction === NO_JURISDICTION ? j !== '' : j !== f.jurisdiction) return false
    }
    if (f.tag !== undefined && !tagsOf(c).includes(f.tag)) return false
    if (f.category !== undefined && c.category !== f.category) return false
    if (f.status !== undefined && clauseStatusOf(c) !== f.status) return false
    return true
  })
}

function bump(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

/**
 * The nav groups with the number of clauses behind each value. Every group counts the whole list it
 * is given: not narrowed by q, status or the other groups, so the numbers stay put while the user
 * clicks around. Jurisdictions and categories are alphabetical (the none bucket last, and only when
 * some clause lacks a jurisdiction); tags run by count, then alphabetically.
 */
export function navCounts(clauses: Clause[]): { jurisdictions: NavCount[]; tags: NavCount[]; categories: NavCount[] } {
  const jurisdictions = new Map<string, number>()
  const tags = new Map<string, number>()
  const categories = new Map<string, number>()
  let withoutJurisdiction = 0

  for (const c of clauses) {
    const jurisdiction = jurisdictionOf(c)
    if (jurisdiction === '') withoutJurisdiction += 1
    else bump(jurisdictions, jurisdiction)
    for (const tag of new Set(tagsOf(c))) if (tag !== '') bump(tags, tag)
    if (c.category) bump(categories, c.category)
  }

  const { compare } = getCollator()
  const alphabetical = (a: NavCount, b: NavCount) => compare(a.value, b.value)
  const entries = (counts: Map<string, number>): NavCount[] =>
    [...counts].map(([value, count]) => ({ value, count }))

  const jurisdictionList = entries(jurisdictions).sort(alphabetical)
  if (withoutJurisdiction > 0) jurisdictionList.push({ value: NO_JURISDICTION, count: withoutJurisdiction })

  return {
    jurisdictions: jurisdictionList,
    tags: entries(tags).sort((a, b) => b.count - a.count || alphabetical(a, b)),
    categories: entries(categories).sort(alphabetical),
  }
}

/** How many clauses each status filter would show, under the jurisdiction, tag and category filters (not q). */
export function statusCounts(
  clauses: Clause[],
  f: Pick<ClauseFilter, 'jurisdiction' | 'tag' | 'category'>,
): Record<'all' | ClauseStatus, number> {
  const counts = { all: 0, approved: 0, draft: 0 }
  for (const c of matchClauses(clauses, { jurisdiction: f.jurisdiction, tag: f.tag, category: f.category })) {
    counts.all += 1
    counts[clauseStatusOf(c)] += 1
  }
  return counts
}
