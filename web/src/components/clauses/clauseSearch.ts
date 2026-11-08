// The /clauses URL: `?jurisdiction=&tag=&category=&status=&clause=`. Every value is untrusted (anyone
// can hand-edit a link), so the parser keeps only what the page can use and drops the rest rather
// than throwing: a bad link opens the plain library.
import { CLAUSE_STATUSES, type ClauseStatus } from './clauseStatus'

export type ClausesSearch = {
  jurisdiction?: string
  tag?: string
  category?: string
  status?: ClauseStatus
  clause?: string
}

const MAX_VALUE_LENGTH = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A usable filter value, or undefined. The router parses `?tag=2024` into the number 2024, so a
 * finite number is read as its text. Anything else that is not a string (arrays, objects, booleans,
 * null) is dropped, and so is a string that is empty once its surrounding spaces are trimmed. A
 * stored value can carry such spaces (older saves kept them), so `matchClauses` and the nav read
 * stored values trimmed as well. Long values are cut to 100 characters (code points: cutting inside
 * a surrogate pair would leave a lone half that `encodeURIComponent` refuses to encode).
 */
function textOf(value: unknown): string | undefined {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value
  if (typeof text !== 'string') return undefined
  // Trim first: a value of spaces is empty.
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  return trimmed.length <= MAX_VALUE_LENGTH ? trimmed : Array.from(trimmed).slice(0, MAX_VALUE_LENGTH).join('')
}

function statusOf(value: unknown): ClauseStatus | undefined {
  return CLAUSE_STATUSES.find((status) => status === value)
}

function clauseIdOf(value: unknown): string | undefined {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : undefined
}

/** The route's `validateSearch`. Keys that are absent or unusable are left out, never set to undefined. */
export function parseClausesSearch(search: Record<string, unknown>): ClausesSearch {
  const parsed: ClausesSearch = {}
  const jurisdiction = textOf(search.jurisdiction)
  const tag = textOf(search.tag)
  const category = textOf(search.category)
  const status = statusOf(search.status)
  const clause = clauseIdOf(search.clause)
  if (jurisdiction !== undefined) parsed.jurisdiction = jurisdiction
  if (tag !== undefined) parsed.tag = tag
  if (category !== undefined) parsed.category = category
  if (status !== undefined) parsed.status = status
  if (clause !== undefined) parsed.clause = clause
  return parsed
}
