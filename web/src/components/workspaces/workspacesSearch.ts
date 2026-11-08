import type { WorkspaceSortKey } from '@/lib/workspaceSort'

// The Workspaces page's filters as URL search params (QA #19): `scope` (the segment), `q` (the
// filter text), `sort` and `view`. A filtered view can be bookmarked, shared and reached with Back.
// The defaults are left out of the URL: no scope is All, no query is none, and no sort or view is
// the user's stored preference (the page still stores each choice, for the next bare visit).

export type WorkspacesScope = 'all' | 'shared' | 'private'
export type WorkspacesView = 'grid' | 'list'

export type WorkspacesSearch = {
  scope?: Exclude<WorkspacesScope, 'all'>
  q?: string
  sort?: WorkspaceSortKey
  view?: WorkspacesView
}

const SORTS: readonly string[] = ['newest', 'oldest', 'name', 'docs'] satisfies WorkspaceSortKey[]

/**
 * The route's `validateSearch`: what it knows, else `undefined`. Explicit `undefined` for a dropped
 * key: the router merges the raw search under what this returns, so a key that is merely absent
 * (`?view=bogus`) would still arrive.
 */
export function parseWorkspacesSearch(raw: Record<string, unknown>): WorkspacesSearch {
  const q = typeof raw.q === 'string' || typeof raw.q === 'number' ? String(raw.q) : ''
  return {
    scope: raw.scope === 'shared' || raw.scope === 'private' ? raw.scope : undefined,
    q: q === '' ? undefined : q,
    sort: typeof raw.sort === 'string' && SORTS.includes(raw.sort) ? (raw.sort as WorkspaceSortKey) : undefined,
    view: raw.view === 'grid' || raw.view === 'list' ? raw.view : undefined,
  }
}

/** `current` with `change` laid over it, the defaults (All, an empty query) and `undefined`s dropped. */
export function withWorkspacesSearch(
  current: WorkspacesSearch,
  change: { scope?: WorkspacesScope; q?: string; sort?: WorkspaceSortKey; view?: WorkspacesView },
): WorkspacesSearch {
  const next: Record<string, unknown> = { ...current, ...change }
  if (next.scope === 'all') delete next.scope
  if (next.q === '') delete next.q
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  return next as WorkspacesSearch
}
