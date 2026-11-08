import { useQuery } from '@tanstack/react-query'
import { useMatches } from '@tanstack/react-router'

import { titleRouteOf, type EntityNames, type TitleMatch, type TitleRoute } from '@/lib/documentTitle'
import type { Workspace } from '@/types/api'

// Read-only views of the caches the pages fill: `enabled: false` never fetches, it re-renders the
// reader when a page's query lands. The tab title and the breadcrumb name a record page after
// its record this way without a request of their own. v5 wants a queryFn even on a disabled
// query, hence the stub; a URL without that id reads a sentinel key.
const never = () => Promise.resolve(undefined as never)
const NONE = '__none__'

function useCached<T>(key: readonly unknown[]): T | undefined {
  return useQuery<T>({ queryKey: key, queryFn: never, enabled: false }).data
}

/** The names of the workspace and document the route's params point at. */
export function useRouteEntityNames(params: Readonly<Record<string, string>>): EntityNames {
  const workspaceId = params.workspaceId ?? NONE
  const workspace = useCached<{ name?: string }>(['workspace', workspaceId])
  // The list is cached on nearly every page (dashboard, workspaces, the explorer), so it names a
  // workspace whose own query has not run.
  const workspaces = useCached<Workspace[]>(['workspaces'])
  const document = useCached<{ title?: string }>(['document', params.documentId ?? NONE])
  return {
    workspace: workspace?.name ?? (Array.isArray(workspaces) ? workspaces.find((w) => w.id === workspaceId)?.name : undefined),
    document: document?.title,
  }
}

/** The deepest match, its params and its not-found state. Shared structurally, so a reader
 *  re-renders when the route or a param changes, not on a search-only change (?doc=, ?folder=). */
export function useTitleRoute(): TitleRoute {
  return useMatches({
    select: (matches) => titleRouteOf(matches as unknown as ReadonlyArray<TitleMatch>),
    structuralSharing: true,
  })
}
