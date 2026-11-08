import { useMatches, type StaticDataRouteOption } from '@tanstack/react-router'
import { useUIStore } from '@/store/uiStore'

// Per-route shell metadata (spec section 4). A route opts in through its
// `staticData`; nothing here is read from the URL, so a route that sets none of
// these keys gets the app shell it always had.
//   shell: 'bare'     AppLayout renders no rail, no header, no padding (8.4)
//   homeCrumb: 'icon' the breadcrumb's Home is the icon alone (8.1)
//   flush: true       the page owns its scroll and its padding (app shell only)
// The rail is not a route's to set (QA 2026-11-04 #19): it is the user's one
// stored choice on every route (useRailCollapsed below).
declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    shell?: 'app' | 'bare'
    homeCrumb?: 'icon'
    flush?: true
  }
}

/**
 * The frame a `flush` page wraps itself in: the padding the shell gives every other page, and the
 * one box that scrolls. Inside the shell's own padded wrapper a page is as tall as its content (that
 * wrapper has no `min-h-0`), so panes would never scroll on their own and `main` would scroll instead.
 */
export const FLUSH_FRAME = 'flex min-h-0 flex-1 flex-col overflow-y-auto p-4 shell:p-6'

export type RouteShell = {
  shell: 'app' | 'bare'
  homeCrumb?: 'icon'
  flush: boolean
}

type ShellMatch = { routeId: string; staticData?: StaticDataRouteOption }

/**
 * Folds the matched routes (root first, leaf last) into one shell description.
 * Walking from the deepest match, the first match that sets a key wins for that
 * key, so a child route can override its layout route and keys resolve
 * independently of each other.
 */
export function resolveRouteShell(matches: ReadonlyArray<ShellMatch>): RouteShell {
  const resolved: RouteShell = { shell: 'app', flush: false }
  let shellSet = false
  let flushSet = false
  for (let i = matches.length - 1; i >= 0; i--) {
    const { staticData } = matches[i]
    if (!staticData) continue
    if (!shellSet && staticData.shell !== undefined) {
      resolved.shell = staticData.shell
      shellSet = true
    }
    if (!flushSet && staticData.flush !== undefined) {
      resolved.flush = staticData.flush === true
      flushSet = true
    }
    if (resolved.homeCrumb === undefined && staticData.homeCrumb !== undefined) {
      resolved.homeCrumb = staticData.homeCrumb
    }
  }
  return resolved
}

/**
 * The current route's shell description. Subscribes to the router's matches
 * store through `select`, with `structuralSharing` so the subscriber re-renders
 * only when the resolved shell changes: `resolveRouteShell` returns a new object
 * every call and the store's selector compares by `===`, so `select` alone would
 * re-render on every match change, including each `?doc=` / `?folder=` change.
 */
export function useRouteShell(): RouteShell {
  return useMatches({ select: resolveRouteShell, structuralSharing: true })
}

/** Whether the rail is collapsed: the user's stored choice, the same on every route. */
export function useRailCollapsed(): boolean {
  return useUIStore((s) => s.sidebarCollapsed)
}

/** The header toggle's action: flips the stored choice. */
export function useToggleRail(): () => void {
  return useUIStore((s) => s.toggleSidebar)
}
