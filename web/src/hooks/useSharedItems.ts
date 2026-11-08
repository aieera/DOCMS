import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import { getDocument } from '@/api/documents'
import { getMyGrants, type Permission } from '@/api/permissions'
import { useSharedWithMe } from '@/hooks/useFolders'
import { usePeople } from '@/hooks/usePeople'
import { useWorkspaces } from '@/hooks/useWorkspaces'
import { runBatched } from '@/lib/runBatched'
import {
  SHARED_DOC_CAP,
  pickHighestGrants,
  toSharedItems,
  type SharedItem,
} from '@/lib/sharedItems'
import type { Document } from '@/types/api'

// A document that cannot be loaded is dropped without a word, so the client must not
// toast it either. The two sources below report their own failure (the page's banner with
// Retry), so they are silent too: one failure, one message.
const SILENT = { suppressErrorToast: true }
const FETCH_CONCURRENCY = 5

type SharedDocument = { doc: Document; grant: Permission }

/**
 * A failure that says the document service could not be asked, not that this one
 * document is unavailable: no HTTP response at all (network, timeout) or a 5xx. A 403 or
 * a 404 is the reader's stale grant; anything that is not an HTTP error is a bug, and a
 * bug is not an outage to put in front of the reader.
 */
function isOutage(e: unknown): boolean {
  return isAxiosError(e) && (!e.response || e.response.status >= 500)
}

/**
 * Documents shared with the caller: the policy service's self-scoped grants
 * (`/permissions/mine`) name them, the document service supplies each one. One grant
 * stands for a document (the highest capability), the newest {@link SHARED_DOC_CAP}
 * are fetched, and a grant whose document has since been deleted or become unreadable
 * (403, 404) is dropped: a stale grant row is not the reader's problem.
 *
 * The one case that is the reader's problem: documents were asked for and EVERY request
 * failed as an outage (no response, or a 5xx). That is the document service being down,
 * and quietly dropping all of them would read as "Nothing shared yet". The source then
 * fails, so the page says so and offers Retry. A single 404 among them means the service
 * answered, so the usual rule holds.
 */
async function fetchSharedDocuments(): Promise<{ docs: SharedDocument[]; capped: boolean }> {
  const grants = pickHighestGrants(await getMyGrants(SILENT))
  // Slice BEFORE fetching: the cap bounds the requests, and it is the newest that stay.
  const wanted = grants.slice(0, SHARED_DOC_CAP)
  const loaded: (SharedDocument | undefined)[] = new Array(wanted.length)
  const errors: unknown[] = new Array(wanted.length)
  const results = await runBatched(
    wanted,
    async (grant, i) => {
      try {
        loaded[i] = { doc: await getDocument(grant.resource_id, SILENT), grant }
      } catch (e) {
        errors[i] = e
        throw e
      }
    },
    { concurrency: FETCH_CONCURRENCY },
  )
  if (wanted.length > 0 && results.every((r) => !r.ok && isOutage(errors[r.index]))) {
    throw new Error('The document service could not be reached')
  }
  return {
    docs: loaded.filter((d): d is SharedDocument => d !== undefined),
    capped: grants.length > SHARED_DOC_CAP,
  }
}

function uniqueIds(ids: Iterable<string | undefined>): string[] {
  return [...new Set([...ids].filter((id): id is string => !!id))]
}

export interface SharedItemsResult {
  /** Documents and folders, newest first. Rows arrive as each source settles. */
  items: SharedItem[]
  /** Per kind, unfiltered. Absent while that kind's source has not loaded: never 0. */
  counts: { documents?: number; folders?: number }
  /** More than {@link SHARED_DOC_CAP} documents were shared; `items` holds the newest. */
  capped: boolean
  /** A source has not settled yet (loaded or failed) for the first time. */
  isLoading: boolean
  docsFailed: boolean
  foldersFailed: boolean
  bothFailed: boolean
  /** Refetches whichever source failed. */
  retry: () => void
}

/**
 * Everything shared with the signed-in user, as `SharedItem`s. This hook is the only
 * place that knows where they come from; when the unified feed (BB-204) ships, its
 * sources are replaced here and nothing else changes.
 *
 * - documents: query `['shared-with-me', 'documents']` (above)
 * - folders: `useSharedWithMe()` (`['shared-with-me']`)
 * - sharer names: the user directory through `usePeople`; an id it cannot name stays
 *   nameless (the directory lists active users only, up to 200)
 * - workspace names: the `['workspaces']` cache, so a workspace the viewer is not a
 *   member of stays nameless
 */
export function useSharedItems(): SharedItemsResult {
  const folders = useSharedWithMe(SILENT)
  const documents = useQuery({
    queryKey: ['shared-with-me', 'documents'],
    queryFn: fetchSharedDocuments,
    staleTime: 30_000,
  })
  const workspaces = useWorkspaces()

  const docs = documents.data?.docs
  const sharerIds = useMemo(() => uniqueIds((docs ?? []).map((d) => d.grant.granted_by)), [docs])
  const people = usePeople(sharerIds)
  // `usePeople` hands back fresh functions every render, so the items below are keyed on
  // the names it resolved (a string), not on the functions. Otherwise every render would
  // rebuild the list and break the identity callers memoise on.
  const resolvedNames = JSON.stringify(
    sharerIds.map((id) => (people.has(id) ? people.nameOf(id) : null)),
  )

  const workspaceNames = useMemo(
    () => new Map((workspaces.data ?? []).map((w) => [w.id, w.name] as const)),
    [workspaces.data],
  )

  const folderRows = folders.data
  const items = useMemo(() => {
    const names: (string | null)[] = JSON.parse(resolvedNames)
    const nameById = new Map(sharerIds.map((id, i) => [id, names[i] ?? undefined] as const))
    return toSharedItems({
      docs: docs ?? [],
      folders: folderRows ?? [],
      workspaceNames,
      sharerName: (id) => (id ? nameById.get(id) : undefined),
    })
  }, [docs, folderRows, workspaceNames, sharerIds, resolvedNames])

  const docsFailed = documents.isError
  const foldersFailed = folders.isError
  const { refetch: refetchDocuments } = documents
  const { refetch: refetchFolders } = folders
  const retry = useCallback(() => {
    if (docsFailed) void refetchDocuments()
    if (foldersFailed) void refetchFolders()
  }, [docsFailed, foldersFailed, refetchDocuments, refetchFolders])

  return {
    items,
    counts: {
      documents: docs ? docs.length : undefined,
      folders: folderRows ? folderRows.length : undefined,
    },
    capped: documents.data?.capped ?? false,
    isLoading: documents.isPending || folders.isPending,
    docsFailed,
    foldersFailed,
    bothFailed: docsFailed && foldersFailed,
    retry,
  }
}
