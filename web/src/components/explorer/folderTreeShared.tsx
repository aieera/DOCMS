import { createContext, useContext, useEffect, useLayoutEffect, useMemo, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { sortFolders } from '@/components/explorer/explorerItem'
import { cn } from '@/lib/cn'
import { intlLocale } from '@/lib/formatters'
import type { Folder } from '@/types/api'

// What the folder tree's two component files (`FolderTree`, `FolderTreeItem`) share, and nothing
// that renders: the tree owns what its items have in common (which are open, which is the tab stop,
// how a folder is opened) and hands it over through `FolderTreeContext`. It holds no component on
// purpose: a file of components may export only components for fast refresh to work.

/** The key of the workspace's own item: no folder has it (ids are UUIDs). */
export const ROOT_KEY = ':root'

/** How long a drag has to hover a closed folder before the folder opens. */
const HOVER_EXPAND_MS = 700

export type FolderTreeContextValue = {
  workspaceId: string
  /** The open folder; null at the workspace root. */
  openId: string | null
  /** The keys (`ROOT_KEY` or a folder id) of the open items. */
  expanded: ReadonlySet<string>
  setOpen(key: string, open: boolean): void
  /** The key of the item that is the tab stop (the one with `tabIndex` 0), while that item is there. */
  stop: string
  /** The tab stop's item is in the tree: reported by the item itself, and withdrawn when it goes. */
  stopPresent: boolean
  setStopPresent(present: boolean): void
  /** Opens a folder from the tree (null: the workspace), and tells the tree's caller. */
  pick(folderId: string | null): void
}

export const FolderTreeContext = createContext<FolderTreeContextValue | null>(null)

export function useFolderTree(): FolderTreeContextValue {
  const value = useContext(FolderTreeContext)
  if (!value) throw new Error('useFolderTree must be used inside a FolderTree')
  return value
}

/** `folders` by name, in the UI language: the order of the Details list, and of a tree. `omitId` leaves one out (the workspace's root folder). */
export function useSortedFolders(folders: Folder[] | undefined): Folder[] {
  useTranslation('common') // a language switch re-renders, and the names re-sort
  const locale = intlLocale()
  return useMemo(() => sortFolders(folders ?? [], 'name', 'asc', locale), [folders, locale])
}

/**
 * The `tabIndex` of the item `key`: 0 for the tab stop, -1 for the rest. The item that is the stop
 * says it is there; while it is not (collapsed away, deleted, not loaded yet) the workspace's item
 * is the stop, so the tree is always one tab stop and never none.
 */
export function useTabStop(key: string): 0 | -1 {
  const { stop, stopPresent, setStopPresent } = useFolderTree()
  const isStop = stop === key
  const isRoot = key === ROOT_KEY
  useLayoutEffect(() => {
    // The workspace's item is always there: it is the fallback, not a stop to wait for.
    if (!isStop || isRoot) return
    setStopPresent(true)
    return () => setStopPresent(false)
  }, [isStop, isRoot, setStopPresent])
  return isStop || (isRoot && !stopPresent) ? 0 : -1
}

/** A drag that hovers a closed item for 700ms opens it, so a deep target can be reached without dropping. */
export function useHoverExpand(hovered: boolean, key: string, expandable: boolean) {
  const { expanded, setOpen } = useFolderTree()
  const open = expanded.has(key)
  useEffect(() => {
    if (!hovered || !expandable || open) return
    const timer = setTimeout(() => setOpen(key, true), HOVER_EXPAND_MS)
    return () => clearTimeout(timer)
  }, [hovered, expandable, open, key, setOpen])
}

/** The classes of an item's row: 32px, current or hovered, and the outline of a drag over it (ring: the drop would land). */
export function rowClass(current: boolean, drop: 'valid' | 'invalid' | null): string {
  return cn(
    'flex h-8 cursor-pointer items-center rounded-lg text-sm text-foreground transition-colors',
    // The item (the `li`, which holds its subfolders too) takes focus; its own row shows it, and no row below.
    '[li:focus-visible>&]:ring-2 [li:focus-visible>&]:ring-inset [li:focus-visible>&]:ring-ring',
    current ? 'bg-accent font-medium' : 'hover:bg-accent',
    drop !== null && 'outline outline-2 -outline-offset-2',
    drop === 'valid' && 'outline-primary',
    drop === 'invalid' && 'cursor-not-allowed outline-destructive',
  )
}

/**
 * A click on the row opens its folder. One that comes from something the row renders in a portal
 * (a menu, a dialog) bubbles through React into the row: it is not a click on it.
 */
export function onRowClick(open: () => void) {
  return (e: MouseEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.target as Node)) open()
  }
}
