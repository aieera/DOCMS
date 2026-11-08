// The document viewer's URL state (spec §10): which page, mode, copy and inspector tab the link
// opens on. Everything is optional, so a plain link to the document (no `search`) still type-checks
// and opens page 1 in preview on the Overview tab. `parseViewerSearch` is the route's
// `validateSearch`: it drops what it does not know instead of failing, so a stale or hand-edited
// link opens the viewer rather than an error page.

export type ViewerMode = 'preview' | 'text' | 'redact'
export type ViewerCopy = 'original' | 'watermarked'
export type ViewerTab =
  | 'overview'
  | 'analysis'
  | 'compliance'
  | 'activity'
  | 'entities'
  | 'relationships'
  | 'workflow'
  | 'signatures'

/** The inspector's tabs, in the order they are shown. */
export const VIEWER_TABS: readonly ViewerTab[] = [
  'overview',
  'analysis',
  'compliance',
  'activity',
  'entities',
  'relationships',
  'workflow',
  'signatures',
]

const VIEWER_MODES: readonly ViewerMode[] = ['preview', 'text', 'redact']
const VIEWER_COPIES: readonly ViewerCopy[] = ['original', 'watermarked']

export interface ViewerSearch {
  /** 1-based page the viewer opens on (the Ask page's citations link with it). */
  page?: number
  mode?: ViewerMode
  copy?: ViewerCopy
  tab?: ViewerTab
  /** `?doctype=note|wiki` opens the collaborative editor on a brand-new note straight away, before
   *  the document itself has loaded and said what it is (`doc_type`). */
  doctype?: 'note' | 'wiki'
}

// Every label key is a literal, held by these maps (PF-4): a component reads
// `t(VIEWER_TAB_LABEL[tab])`, never `t('viewer.tab.' + tab)`, so the unused-key guard sees each key.
// The strings are in the `documents` namespace. These maps are their own readers as far as that
// guard goes: it passes with the maps alone, so the component that renders them (the inspector's
// tab list, the toolbar's mode control) has to exist for the keys to be used at all.
export const VIEWER_TAB_LABEL: Record<ViewerTab, string> = {
  overview: 'viewer.tab.overview',
  analysis: 'viewer.tab.analysis',
  compliance: 'viewer.tab.compliance',
  activity: 'viewer.tab.activity',
  entities: 'viewer.tab.entities',
  relationships: 'viewer.tab.relationships',
  workflow: 'viewer.tab.workflow',
  signatures: 'viewer.tab.signatures',
}

export const VIEWER_MODE_LABEL: Record<ViewerMode, string> = {
  preview: 'viewer.mode.preview',
  text: 'viewer.mode.text',
  redact: 'viewer.mode.redact',
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return allowed.find((candidate) => candidate === value)
}

export function parseViewerSearch(raw: Record<string, unknown>): ViewerSearch {
  const out: ViewerSearch = {}
  // A page arrives as a string from the URL and as a number from a typed `<Link search>`.
  const rawPage = raw.page
  const page = typeof rawPage === 'string' || typeof rawPage === 'number' ? Number(rawPage) : NaN
  if (Number.isFinite(page) && page >= 1) out.page = Math.floor(page)
  const mode = oneOf(VIEWER_MODES, raw.mode)
  if (mode) out.mode = mode
  const copy = oneOf(VIEWER_COPIES, raw.copy)
  if (copy) out.copy = copy
  const tab = oneOf(VIEWER_TABS, raw.tab)
  if (tab) out.tab = tab
  const doctype = oneOf(['note', 'wiki'] as const, raw.doctype)
  if (doctype) out.doctype = doctype
  return out
}

/**
 * The page to show: `page` kept inside 1..count, page 1 without one. While the page count is not
 * known (`count` is null, or not a finite number) the requested page is trusted, so a deep link does
 * not snap to page 1 before the PDF has loaded.
 */
export function clampPage(page: number | undefined, count: number | null): number {
  const wanted = page === undefined || !Number.isFinite(page) ? 1 : Math.floor(page)
  const atLeastOne = Math.max(1, wanted)
  return count === null || !Number.isFinite(count) ? atLeastOne : Math.min(atLeastOne, Math.max(1, count))
}
