import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useRouter, useRouterState, useSearch } from '@tanstack/react-router'
import { create } from 'zustand'

import type { ExplorerData } from './useExplorerData'

// Back, Forward and Up for the files explorer, on the URL's `?folder=`. The browser's history
// does the moving (Back and Forward call it, so they equal the browser's buttons); the stacks
// only remember which folders those moves lead to, so the buttons know when they are possible.
// Every folder change is reconciled against the stacks, whoever caused it.

/** Folders to go back to and forward to, nearest last in `back`, first in `forward`. `null` is the workspace root. */
export type Stacks = { back: (string | null)[]; forward: (string | null)[] }

type Intent = 'go' | 'back' | 'forward'

export type ExplorerHistory = {
  canBack: boolean
  canForward: boolean
  canUp: boolean
  back(): void
  forward(): void
  /** To the open folder's parent, or the workspace root when it has none. */
  up(): void
  /** Opens a folder (null: the workspace root) as a new history entry; the folder that is already open is ignored. */
  go(folderId: string | null): void
}

/**
 * The stacks after the open folder changed from `from` to `to`. `intent` says who moved: this
 * hook's own `go`, `back` or `forward`; with none (the browser's buttons, a link) the move is
 * inferred from where it landed. An intent is honoured only when the landing agrees with it: a
 * `back` that landed anywhere but on top of `back` (a stale one, or a double step), or a
 * `forward` that did not land on the head of `forward`, is read as the inference reads it.
 * A `forward` is tested against the head of `forward` alone, so a folder that heads both stacks
 * (A, B, A) still moves the way it was asked to. Anything that is not a step along the stacks is
 * a `go`, which clears `forward`.
 */
export function reconcile(s: Stacks, from: string | null, to: string | null, intent: Intent | null): Stacks {
  // (`Array.prototype.at` is not in the project's lib target.)
  const inferred: Intent = to === s.back[s.back.length - 1] ? 'back' : to === s.forward[0] ? 'forward' : 'go'
  const honoured = intent === 'go' || (intent === 'back' && inferred === 'back') || (intent === 'forward' && to === s.forward[0])
  const kind = honoured ? intent : inferred
  if (kind === 'back') return { back: s.back.slice(0, -1), forward: [from, ...s.forward] }
  if (kind === 'forward') return { back: [...s.back, from], forward: s.forward.slice(1) }
  return { back: [...s.back, from], forward: [] }
}

const EMPTY: Stacks = { back: [], forward: [] }

// Memory only: a reload starts from the URL alone. `intent` is the move this hook has just asked
// the router for: it is read by the folder change it causes, and dropped by the first location
// change that leaves the folder as it was (so it never outlives its move). While it is set,
// `back` and `forward` wait: a second click before the first move has landed would otherwise
// step twice and be reconciled once.
type HistoryStore = { byWorkspace: Record<string, Stacks>; intent: Intent | null }
export const useExplorerHistoryStore = create<HistoryStore>()(() => ({ byWorkspace: {}, intent: null }))

const stacksOf = (workspaceId: string): Stacks => useExplorerHistoryStore.getState().byWorkspace[workspaceId] ?? EMPTY

/**
 * What Up waits for, from `useExplorerData`: Up goes to `parentId`, which is only known once the
 * open folder has answered and the folder lists have loaded (and loaded, not failed: see
 * `parentKnown`). Before that it would target the workspace root whatever the folder's real parent is.
 */
export type UpReadiness = Pick<ExplorerData, 'folderSettled' | 'isFoldersLoading' | 'parentKnown'>

export function useExplorerHistory(
  workspaceId: string,
  folderId: string | null,
  parentId: string | null,
  ready: UpReadiness,
): ExplorerHistory {
  const navigate = useNavigate()
  const router = useRouter()
  const stacks = useExplorerHistoryStore((s) => s.byWorkspace[workspaceId]) ?? EMPTY
  // The first entry of the browser's history has nothing before it, whatever the stacks hold (the
  // page was opened on a folder, or a link led here): Back would land nowhere.
  const atStart = useRouterState({ select: (s) => s.location.state.__TSR_index === 0 })

  // Each workspace starts with empty stacks, on mount and whenever the workspace changes; they are
  // dropped on the way out, so a stale set is never read for a render.
  useEffect(() => {
    useExplorerHistoryStore.setState((s) => ({ byWorkspace: { ...s.byWorkspace, [workspaceId]: EMPTY }, intent: null }))
    return () => {
      useExplorerHistoryStore.setState((s) => {
        const byWorkspace = { ...s.byWorkspace }
        delete byWorkspace[workspaceId]
        return { byWorkspace, intent: null }
      })
    }
  }, [workspaceId])

  // Every folder change within a workspace is reconciled once, with the intent that asked for it.
  // The first folder of a mount or of a workspace is where the history starts, not a move. A
  // change of the search that keeps the folder (a document opened or closed, a query) is not a
  // move for the stacks, and ends whatever intent was waiting for it. The search is read from the
  // route's matches, as the folder is, so both change in the same render (the router's own
  // `location` runs ahead of its matches).
  const searchKey = useSearch({ strict: false, select: (s) => JSON.stringify(s) })
  const seen = useRef<{ workspaceId: string; folderId: string | null; searchKey: string } | null>(null)
  useEffect(() => {
    const previous = seen.current
    seen.current = { workspaceId, folderId, searchKey }
    if (!previous || previous.workspaceId !== workspaceId) return
    if (previous.folderId === folderId) {
      if (previous.searchKey !== searchKey) useExplorerHistoryStore.setState({ intent: null })
      return
    }
    useExplorerHistoryStore.setState((s) => ({
      byWorkspace: { ...s.byWorkspace, [workspaceId]: reconcile(s.byWorkspace[workspaceId] ?? EMPTY, previous.folderId, folderId, s.intent) },
      intent: null,
    }))
  }, [workspaceId, folderId, searchKey])

  // A new history entry cuts off the browser's forward entries, whatever it opens, so the forward
  // stack goes with them (a document opened in Quick look after a Back, say). Replacing an entry
  // cuts nothing.
  useEffect(
    () =>
      router.history.subscribe(({ action }) => {
        if (action.type !== 'PUSH') return
        useExplorerHistoryStore.setState((s) => {
          const current = s.byWorkspace[workspaceId]
          return current && current.forward.length > 0
            ? { byWorkspace: { ...s.byWorkspace, [workspaceId]: { ...current, forward: [] } } }
            : s
        })
      }),
    [router, workspaceId],
  )

  const go = useCallback(
    (id: string | null) => {
      if (id === folderId) return
      useExplorerHistoryStore.setState({ intent: 'go' })
      void navigate({
        to: '.',
        search: (s: Record<string, unknown>) => ({ ...s, folder: id ?? undefined, q: undefined, doc: undefined }),
      })
    },
    [folderId, navigate],
  )

  const back = useCallback(() => {
    // `canGoBack` is false at the first entry of the browser's history, whatever the stacks say (a
    // Back that lands nowhere changes no folder, so it would leave its intent set for the next move).
    if (useExplorerHistoryStore.getState().intent !== null || stacksOf(workspaceId).back.length === 0 || !router.history.canGoBack()) return
    useExplorerHistoryStore.setState({ intent: 'back' })
    router.history.back()
  }, [workspaceId, router])

  const forward = useCallback(() => {
    if (useExplorerHistoryStore.getState().intent !== null || stacksOf(workspaceId).forward.length === 0) return
    useExplorerHistoryStore.setState({ intent: 'forward' })
    router.history.forward()
  }, [workspaceId, router])

  const canUp = !!folderId && ready.folderSettled && !ready.isFoldersLoading && ready.parentKnown
  const up = useCallback(() => {
    if (canUp) go(parentId)
  }, [canUp, go, parentId])

  return useMemo(
    () => ({ canBack: stacks.back.length > 0 && !atStart, canForward: stacks.forward.length > 0, canUp, back, forward, up, go }),
    [stacks, atStart, canUp, back, forward, up, go],
  )
}
