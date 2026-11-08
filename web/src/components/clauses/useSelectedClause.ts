// The clause `?clause=` names. Usually a row of the library; a link can also name one beyond the
// first 200 or one that has been deleted, so a clause the library lacks is read on its own, once.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { httpStatus } from '@/api/client'
import { getClause, type Clause } from '@/api/clauses'
import { clauseKeys, type ClauseLibrary } from './useClauseLibrary'

// The pane reports a failed read itself, once; the client's generic toast would be a second one.
const QUIET = { suppressErrorToast: true } as const

export type SelectedClause = {
  /** The clause to show, whichever read found it. Filters never hide it. */
  clause: Clause | undefined
  /** A clause is named and its reads are still on their way. */
  isPending: boolean
  /** The service does not have the link's clause. Stays true after the param goes, until another clause is picked. */
  gone: boolean
  /**
   * No clause to show, for a reason that says nothing about the clause: its read failed some other
   * way, or the library itself could not be read. The link stands and `retry` reads again.
   */
  failed: boolean
  retry: () => void
}

/** `dropParam` takes `clause` out of the URL. It is called on a 404, so a reload does not repeat the read. */
export function useSelectedClause(id: string | undefined, lib: ClauseLibrary, dropParam: () => void): SelectedClause {
  const inLibrary = lib.loaded.find((c) => c.id === id)
  // A library that could not be read says nothing about the clause: the link waits for its Retry.
  const libraryFailed = lib.isError && lib.loaded.length === 0

  const lookup = useQuery({
    queryKey: clauseKeys.one(id ?? ''),
    queryFn: () => getClause(id as string, QUIET),
    enabled: id !== undefined && !inLibrary && !lib.isLoading && !libraryFailed,
    retry: false,
  })

  // A 404 means gone even on a background refetch of a clause on screen.
  const missingId = id !== undefined && !inLibrary && httpStatus(lookup.error) === 404 ? id : undefined

  // Remembered, not derived: the 404 has to outlive the param it drops. Adjusted during render, as
  // React documents for state that follows a prop.
  const [goneId, setGoneId] = useState<string | null>(null)
  if (missingId !== undefined) {
    if (goneId !== missingId) setGoneId(missingId)
  } else if (id !== undefined && goneId !== null) {
    setGoneId(null)
  }

  useEffect(() => {
    if (missingId !== undefined) dropParam()
  }, [missingId, dropParam])

  // A row found by the search alone is on screen before its own read returns; once the search
  // moves on, that read keeps it.
  const clause = inLibrary ?? lookup.data ?? lib.clauses.find((c) => c.id === id)

  return {
    clause,
    isPending: id !== undefined && !clause && (lib.isLoading || lookup.isLoading),
    gone: goneId !== null,
    // Only a first read that failed: any other failure of a background refetch keeps the clause on screen.
    failed: id !== undefined && !clause && (libraryFailed || (lookup.isLoadingError && missingId === undefined)),
    retry: () => (libraryFailed ? lib.refetch() : void lookup.refetch()),
  }
}
