// The clause library's data: the first 200 clauses in one call, and the cache helpers every clause
// change shares. The service caps a page, so a library bigger than that is "incomplete": the page
// cannot see all of it, so a typed search, a jurisdiction and a tag are answered from the loaded
// rows and from the server.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'

import { listClauses, type Clause } from '@/api/clauses'
import { matchClauses, NO_JURISDICTION } from './clauseFilters'

/** The filters a capped library hands to the service. */
export type ClauseScope = { jurisdiction?: string; tag?: string }

/** One query key per kind of read. Invalidate the family with `clauseKeys.all`. */
export const clauseKeys = {
  all: ['clauses'] as const,
  library: ['clauses', 'library'] as const,
  // A filter's read is a search with no q, so `patchClauseInCaches` reaches both through this prefix.
  search: (q: string, scope: ClauseScope = {}) =>
    ['clauses', 'search', q, scope.jurisdiction ?? '', scope.tag ?? ''] as const,
  one: (id: string) => ['clauses', 'one', id] as const,
}

// The service answers 200 at most: for `limit` above 200 it falls back to 50, so never raise this.
const PAGE_SIZE = 200
const STALE_MS = 15_000
const SEARCH_DEBOUNCE_MS = 250

// The page reports a failed read itself, once; the client's generic toast would be a second one.
const QUIET = { suppressErrorToast: true } as const

type ClauseList = { clauses: Clause[]; total: number }

const NO_ROWS: Clause[] = []

function totalOf(list: ClauseList | undefined): number {
  const reported = Number(list?.total)
  return Number.isFinite(reported) ? reported : (list?.clauses.length ?? 0)
}

/** `first` in its own order, then the rows of `rest` it lacks. */
function unionById(first: Clause[], rest: Clause[]): Clause[] {
  const seen = new Set(first.map((c) => c.id))
  return [...first, ...rest.filter((c) => !seen.has(c.id))]
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

export type ClauseLibrary = {
  /**
   * The rows to show. With `serverQuery` false they are the whole library and the page filters
   * them itself (`matchClauses`). With it true they already are the answer to q, so the page must
   * NOT filter by q again (it still applies its other filters): the local matches, joined by the
   * server's rows once those arrive (see `useClauseLibrary`).
   */
  clauses: Clause[]
  /**
   * What the library read returned, whatever q and the filters are: the nav counts come from here,
   * and a selected clause stays found.
   */
  loaded: Clause[]
  /**
   * The rows the jurisdiction and tag filters reach, whatever q is: `loaded`, joined in a capped
   * library by what the service holds for those filters. The status counts come from here.
   */
  inScope: Clause[]
  /** How many clauses the library holds, which can exceed `clauses.length`. */
  total: number
  /**
   * How many clauses the service holds for what it was asked (q, jurisdiction, tag), when that is
   * more than it sent, so `clauses` lists only some of them. Undefined when `clauses` holds them
   * all, and until the read behind the rows has answered. It says nothing about what the page
   * narrows further on the client, such as status.
   */
  matched: number | undefined
  /** Every clause is loaded, so local filtering sees the whole library. */
  complete: boolean
  /**
   * Every clause the jurisdiction and tag filters reach is on the client, so what the page filters
   * there is the truth and an empty list proves there is nothing. Otherwise an older clause may match.
   */
  exhaustive: boolean
  /** The library is incomplete and q or a filter went to the server: `clauses` is already narrowed to q. */
  serverQuery: boolean
  /** The library has not loaded yet. */
  isLoading: boolean
  /**
   * `serverQuery` is on and the server's part of the answer is still to come (the typist has not
   * paused, or a read is in flight): `clauses` holds the local matches only until then. Always
   * false when `serverQuery` is false.
   */
  isSearching: boolean
  /** A read failed: the library, the filter's or the search. Rows from an earlier load may still be in `clauses`. */
  isError: boolean
  /** Reload what is on screen. */
  refetch: () => void
}

/**
 * The library's data. The service returns the 200 most recently updated clauses; a bigger library
 * is "incomplete". For an incomplete library a typed q is answered by BOTH:
 * - the loaded rows, filtered locally (`matchClauses`: a substring of name, body, jurisdiction or
 *   tags, so a partial word like "indemn" or a jurisdiction like "EU" matches), shown at once; and
 * - the server's full-text search (whole, stemmed words over name, body and tags, so it also finds
 *   clauses beyond the loaded 200), asked once the typist has paused for 250 ms.
 * The rows are the union, de-duplicated by id: the server's rows first in the server's rank order,
 * then the local-only matches. The search therefore never depends on how big the library is, and a
 * failed or empty search still leaves the local matches.
 *
 * A jurisdiction or tag works the same way, at once: the service's rows for the filter, then the
 * loaded rows it cannot see (it matches a value exactly as stored, so "DE " is not "DE"). Those rows
 * then stand in for the loaded ones under q, and the search carries the filter too (the service
 * ANDs them). Status stays on the client. "No jurisdiction" does too: it has no server form
 * (`jurisdiction=` means no filter at all, and anything else is matched literally).
 */
export function useClauseLibrary(q: string, filters: ClauseScope = {}): ClauseLibrary {
  const term = q.trim()
  const debounced = useDebounced(term, SEARCH_DEBOUNCE_MS)

  const base = useQuery({
    queryKey: clauseKeys.library,
    queryFn: () => listClauses({ limit: PAGE_SIZE }, QUIET),
    staleTime: STALE_MS,
  })

  const baseRows = base.data?.clauses ?? NO_ROWS
  const total = totalOf(base.data)
  const complete = base.data === undefined || baseRows.length >= total

  const jurisdiction = filters.jurisdiction === NO_JURISDICTION ? undefined : filters.jurisdiction
  const { tag } = filters
  const scope: ClauseScope = { ...(jurisdiction && { jurisdiction }), ...(tag && { tag }) }
  const scoped = !complete && Boolean(jurisdiction || tag)

  const serverQuery = !complete && (term !== '' || scoped)
  // Ask only once the typist has paused, so a burst of keystrokes is one request.
  const searchEnabled = !complete && term !== '' && debounced === term

  const filtered = useQuery({
    queryKey: clauseKeys.search('', scope),
    queryFn: () => listClauses({ ...scope, limit: PAGE_SIZE }, QUIET),
    enabled: scoped,
    staleTime: STALE_MS,
  })

  const search = useQuery({
    queryKey: clauseKeys.search(debounced, scope),
    queryFn: () => listClauses({ q: debounced, ...scope, limit: PAGE_SIZE }, QUIET),
    enabled: searchEnabled,
    staleTime: STALE_MS,
  })

  const filterRows = scoped ? filtered.data?.clauses : undefined
  // Only an answer to the term on screen counts: an earlier term's rows are not this one's.
  const serverRows = searchEnabled ? search.data?.clauses : undefined

  const inScope = useMemo(() => {
    if (!scoped) return baseRows
    const local = matchClauses(baseRows, { jurisdiction, tag })
    return filterRows ? unionById(filterRows, local) : local
  }, [scoped, baseRows, jurisdiction, tag, filterRows])

  const clauses = useMemo(() => {
    if (!serverQuery) return baseRows
    const local = matchClauses(inScope, { q: term })
    return serverRows ? unionById(serverRows, local) : local
  }, [serverQuery, baseRows, inScope, term, serverRows])

  const { refetch: refetchBase } = base
  const { refetch: refetchFiltered } = filtered
  const { refetch: refetchSearch } = search
  const refetch = useCallback(() => {
    void refetchBase()
    if (scoped) void refetchFiltered()
    if (searchEnabled) void refetchSearch()
  }, [refetchBase, refetchFiltered, refetchSearch, scoped, searchEnabled])

  const filterWhole = filtered.data !== undefined && filtered.data.clauses.length >= totalOf(filtered.data)

  // The read behind the rows on screen. Rows it did not send are loaded rows it cannot see (a value
  // stored with spaces, a partial word): they match too, and are not in its total.
  const answer = term !== '' ? (searchEnabled ? search.data : undefined) : scoped ? filtered.data : base.data
  const sent = answer?.clauses.length ?? 0
  const held = totalOf(answer)

  return {
    clauses,
    loaded: baseRows,
    inScope,
    total,
    matched: sent < held ? held + clauses.length - sent : undefined,
    complete,
    exhaustive: complete || (scoped && filterWhole),
    serverQuery,
    isLoading: base.isPending,
    // A filter's first read only: a refresh after a change must not dim rows that are right.
    isSearching: serverQuery && (debounced !== term || (searchEnabled && search.isFetching) || (scoped && filtered.isLoading)),
    isError: base.isError || (scoped && filtered.isError) || (searchEnabled && search.isError),
    refetch,
  }
}

function patchInList(old: ClauseList | undefined, id: string, patch: Partial<Clause>): ClauseList | undefined {
  if (!old?.clauses.some((c) => c.id === id)) return old
  return { ...old, clauses: old.clauses.map((c) => (c.id === id ? { ...c, ...patch } : c)) }
}

/**
 * Applies a change the service has confirmed (approve, revoke, an edit) to every cached copy of
 * that clause: the library, any cached search and the single-clause entry. Rows with another id
 * are the same objects as before, and a cache that does not hold the clause keeps its data (an
 * entry is never created), so the screen updates at once with no refetch.
 */
export function patchClauseInCaches(qc: QueryClient, id: string, patch: Partial<Clause>): void {
  const inList = (old: ClauseList | undefined) => patchInList(old, id, patch)
  qc.setQueriesData<ClauseList>({ queryKey: clauseKeys.library }, inList)
  qc.setQueriesData<ClauseList>({ queryKey: ['clauses', 'search'] }, inList)
  qc.setQueryData<Clause>(clauseKeys.one(id), (old) => (old ? { ...old, ...patch } : old))
}
