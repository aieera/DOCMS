import { getCollator } from '@/lib/collator'
import { intlLocale } from '@/lib/formatters'
import { isLegalHold } from '@/lib/lifecycle'
import { wormLockedUntil } from '@/lib/worm'
import type { Document, Folder } from '@/types/api'

// The workspace files page treats a folder and a file as one kind of row. This file is the
// item model and the pure helpers around it: no React, no store, no API.

export type ExplorerItem =
  | { kind: 'folder'; key: `folder:${string}`; id: string; name: string; folder: Folder; itemCount: number; modified?: string }
  | { kind: 'file'; key: `doc:${string}`; id: string; name: string; doc: Document; size: number; modified?: string }

/** The two variants by name, so a caller that just built one can read `itemCount` or `size` without narrowing. */
export type FolderItem = Extract<ExplorerItem, { kind: 'folder' }>
export type FileItem = Extract<ExplorerItem, { kind: 'file' }>

export type ExplorerSort = 'name' | 'modified' | 'size' | 'type'
export type SortDir = 'asc' | 'desc'
export type ExplorerSearch = { folder?: string; doc?: string; q?: string; sort?: ExplorerSort; dir?: SortDir }

const SORTS: readonly ExplorerSort[] = ['name', 'modified', 'size', 'type']
const DIRS: readonly SortDir[] = ['asc', 'desc']
const MAX_QUERY = 200

/** True for one of the four sort columns; the guard for a URL value or a persisted preference. */
export function isExplorerSort(v: unknown): v is ExplorerSort {
  return typeof v === 'string' && (SORTS as readonly string[]).includes(v)
}

/** True for `asc` or `desc`; the guard for a URL value or a persisted preference. */
export function isSortDir(v: unknown): v is SortDir {
  return typeof v === 'string' && (DIRS as readonly string[]).includes(v)
}

/** The gateway sends proto int64 counts and sizes as JSON strings: a finite `Number(v)`, else 0. Never `+` a wire count. */
export function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function toFolderItem(f: Folder): FolderItem {
  return {
    kind: 'folder',
    key: `folder:${f.id}`,
    id: f.id,
    name: f.name,
    folder: f,
    // Two server keys exist for the subfolder count (see types/api.ts); a folder shows documents + subfolders.
    itemCount: num(f.document_count) + num(f.child_folder_count ?? f.children_count),
    modified: f.updated_at ?? f.created_at,
  }
}

export function toFileItem(d: Document): FileItem {
  return {
    kind: 'file',
    key: `doc:${d.id}`,
    id: d.id,
    name: d.title,
    doc: d,
    size: num(d.total_size_bytes),
    modified: d.updated_at ?? d.created_at,
  }
}

/** The upper-cased extension of a file's title ("PDF"), or '' for a folder, a title with none, or one longer than 5 characters. */
export function extOf(item: ExplorerItem): string {
  if (item.kind !== 'file') return ''
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(item.name)
  return m ? m[1].toUpperCase() : ''
}

/**
 * `items` without those whose key is in `keys` (the items a move is hiding). With no keys it is
 * `items` itself, so whatever is memoised on the list keeps its identity.
 */
export function withoutKeys(items: ExplorerItem[], keys: ReadonlySet<string>): ExplorerItem[] {
  return keys.size === 0 ? items : items.filter((item) => !keys.has(item.key))
}

/** The summed size of the files in `items`; folders have no size here and are ignored. */
export function filesSize(items: Iterable<ExplorerItem>): number {
  let total = 0
  for (const item of items) if (item.kind === 'file') total += item.size
  return total
}

/** A file under legal hold (a folder never is). */
export function isOnHold(item: ExplorerItem): boolean {
  return item.kind === 'file' && isLegalHold(item.doc.lifecycle_state)
}

/** The date a file's WORM lock runs to while it binds; null for a folder or a file with no lock. */
export function wormUntilOf(item: ExplorerItem): string | null {
  return item.kind === 'file' ? wormLockedUntil(item.doc.worm_retain_until) : null
}

// An unparseable or missing date sorts as the oldest.
function time(iso: string | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? 0 : t
}

/**
 * Folders sorted client-side (the server sorts documents; the folder list comes whole).
 * `name` and `type` compare names, naturally ("2" before "10") and ignoring case and accents
 * in `locale` (the UI language by default): every folder has the same type. `modified` and
 * `size` (documents plus subfolders) compare their values; ties always fall back to the name,
 * ascending.
 */
export function sortFolders(f: Folder[], sort: ExplorerSort, dir: SortDir, locale: string = intlLocale()): Folder[] {
  const collator = getCollator(locale, { numeric: true, sensitivity: 'base' })
  const sign = dir === 'asc' ? 1 : -1
  const byName = (a: Folder, b: Folder) => collator.compare(a.name, b.name)
  return [...f].sort((a, b) => {
    if (sort === 'name' || sort === 'type') return sign * byName(a, b)
    const primary =
      sort === 'modified'
        ? time(a.updated_at ?? a.created_at) - time(b.updated_at ?? b.created_at)
        : toFolderItem(a).itemCount - toFolderItem(b).itemCount
    return sign * primary || byName(a, b)
  })
}

/** The direction a sort starts in when first chosen: names and types read A to Z, dates and sizes newest and biggest first. */
export function defaultDir(sort: ExplorerSort): SortDir {
  return sort === 'modified' || sort === 'size' ? 'desc' : 'asc'
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

/** The route's `validateSearch` for the files page: keeps only well-formed values and drops the rest (never throws). */
export function parseExplorerSearch(raw: Record<string, unknown>): ExplorerSearch {
  const out: ExplorerSearch = {}
  const folder = str(raw.folder)
  const doc = str(raw.doc)
  const q = str(raw.q)
  if (folder) out.folder = folder
  if (doc) out.doc = doc
  // The cap counts code points, not UTF-16 units: slicing mid-pair would leave a lone surrogate
  // in the URL. A query of only spaces filters nothing, so it is dropped, judged after the cap
  // (a long run of spaces before the text is cut to spaces alone).
  const capped = q ? Array.from(q).slice(0, MAX_QUERY).join('') : ''
  if (capped.trim() !== '') out.q = capped
  if (isExplorerSort(raw.sort)) out.sort = raw.sort
  if (isSortDir(raw.dir)) out.dir = raw.dir
  return out
}

/** The server's `sort_by` column for each sort (BB-304 will make `mime_type` real). */
export const SORT_API: Record<ExplorerSort, string> = {
  name: 'title',
  modified: 'updated_at',
  size: 'size_bytes',
  type: 'mime_type',
}
