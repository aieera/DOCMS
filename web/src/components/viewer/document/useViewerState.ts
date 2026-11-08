// The document viewer's view state (spec §10). Page, mode, copy and inspector tab are the link:
// they live in the URL and are written with `replace`, so Back leaves the viewer instead of
// stepping through every page turn. An embedded viewer (Quick look) is a dialog over another
// page, so it keeps those four in memory and never reads or writes the address bar. Zoom, the
// thumbnail rail and the inspector are the user's preferences, not the document's, so they come
// from the UI store whichever way the viewer is hosted.
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useMemo, useState } from 'react'

import { useUIStore, type ViewerPrefs } from '@/store/uiStore'

import type { ViewerCopy, ViewerMode, ViewerSearch, ViewerTab } from './viewerSearch'

/** The zoom levels the toolbar steps through, in percent. */
export const ZOOM_STEPS = [50, 75, 100, 125, 150, 200] as const

/**
 * The next zoom level in `dir`, held at the ends. A zoom between two steps (a saved preference
 * from an older build, say) goes to the nearest step in the direction asked.
 */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  if (dir === 1) return ZOOM_STEPS.find((step) => step > zoom) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom) ?? ZOOM_STEPS[0]
}

export interface ViewerState {
  /** 1-based; not yet clamped to the page count (the page count is not known here). */
  page: number
  mode: ViewerMode
  /** The copy the link asked for; `ViewerContextValue.copy` is the one actually shown. */
  copy: ViewerCopy | undefined
  tab: ViewerTab
  zoom: number
  thumbs: boolean
  inspector: boolean
  /** Applies a patch. Stable for the life of the hook. */
  set(patch: Partial<Omit<ViewerState, 'set'>>): void
}

type StatePatch = Partial<Omit<ViewerState, 'set'>>
type LinkState = Pick<ViewerState, 'page' | 'mode' | 'copy' | 'tab'>

const DEFAULT_LINK_STATE: LinkState = { page: 1, mode: 'preview', copy: undefined, tab: 'overview' }

/**
 * The link to this view (page, mode, copy, tab), leaving out what a plain link opens on anyway:
 * Quick look's "Open as full page" carries the reader's place with it. With the inspector hidden it
 * names no tab: arriving at a link that names one shows the inspector, and the reader hid it.
 */
export function linkSearchOf(state: LinkState & Pick<ViewerState, 'inspector'>): ViewerSearch {
  const out: ViewerSearch = {}
  if (state.page !== DEFAULT_LINK_STATE.page) out.page = state.page
  if (state.mode !== DEFAULT_LINK_STATE.mode) out.mode = state.mode
  if (state.copy !== undefined) out.copy = state.copy
  if (state.inspector && state.tab !== DEFAULT_LINK_STATE.tab) out.tab = state.tab
  return out
}

/**
 * The patch that opens `tab` and shows the inspector. Hiding the inspector is a preference that
 * lasts across documents, so every request to show a tab (a badge, a link, a toast, entering
 * redaction) shows the inspector too; else it would change a tab nobody can see.
 */
export function showTabPatch(tab: ViewerTab): StatePatch {
  return { tab, inspector: true }
}

/**
 * The patch for a mode change. Every mode change goes through this (PF-10), whoever asks for it —
 * the toolbar, the Open redaction button, the Escape chain — so entering redaction always opens
 * the Compliance tab, where its queue is, and the redaction guard has one function to intercept.
 */
export function modePatch(next: ViewerMode): StatePatch {
  return next === 'redact' ? { mode: next, ...showTabPatch('compliance') } : { mode: next }
}

/**
 * `ViewerContextValue.requestMode` over a `set`: every mode change is `set(modePatch(next))`.
 * `DocumentViewer` builds the context's `requestMode` with it, and the redaction guard (Task 13)
 * wraps the result, so the Compliance-tab rule cannot be lost by writing `set({ mode })` by hand.
 */
export function makeRequestMode(set: ViewerState['set']): (next: ViewerMode) => void {
  return (next) => set(modePatch(next))
}

export function useViewerState(embedded: boolean): ViewerState {
  // Called in both modes (a hook cannot be conditional). An embedded viewer selects nothing, so
  // the page behind it changing its search (typing in the explorer's field, say) does not render
  // it again. Outside a route match there is no search to read, which is the same as an empty one.
  const search = useSearch({
    strict: false,
    shouldThrow: false,
    select: embedded ? () => undefined : undefined,
  }) as ViewerSearch | undefined
  const navigate = useNavigate()
  const [local, setLocal] = useState<LinkState>(DEFAULT_LINK_STATE)
  const prefs = useUIStore((s) => s.viewer)
  const setViewerPrefs = useUIStore((s) => s.setViewerPrefs)

  const set = useCallback(
    (patch: StatePatch) => {
      // The preferences go to the store; whatever is left is the link's. A preference left
      // `undefined` is not a change (the store would keep `undefined`); a link key left
      // `undefined` is: it removes that key from the URL.
      const { zoom, thumbs, inspector, ...link } = patch
      const preferences: Partial<ViewerPrefs> = {}
      if (zoom !== undefined) preferences.zoom = zoom
      if (thumbs !== undefined) preferences.thumbs = thumbs
      if (inspector !== undefined) preferences.inspector = inspector
      if (Object.keys(preferences).length > 0) setViewerPrefs(preferences)
      if (Object.keys(link).length === 0) return
      if (embedded) {
        setLocal((prev) => ({ ...prev, ...link }))
        return
      }
      // `prev` keeps what the viewer does not own (`doctype`); `replace` keeps Back leaving the viewer.
      // (The router types `search` of a `to`-less navigate as `never`: it cannot know the route.)
      const merged = (prev: Record<string, unknown>) => ({ ...prev, ...link })
      void navigate({ search: merged as never, replace: true })
    },
    [embedded, navigate, setViewerPrefs],
  )

  const { page, mode, copy, tab }: LinkState = embedded
    ? local
    : {
        page: search?.page ?? DEFAULT_LINK_STATE.page,
        mode: search?.mode ?? DEFAULT_LINK_STATE.mode,
        copy: search?.copy,
        tab: search?.tab ?? DEFAULT_LINK_STATE.tab,
      }

  return useMemo(
    () => ({ page, mode, copy, tab, zoom: prefs.zoom, thumbs: prefs.thumbs, inspector: prefs.inspector, set }),
    [page, mode, copy, tab, prefs.zoom, prefs.thumbs, prefs.inspector, set],
  )
}
