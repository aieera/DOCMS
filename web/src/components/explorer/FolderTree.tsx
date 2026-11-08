import { useCallback, useId, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { Folder as FolderIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useDropTarget, type DropData } from '@/components/explorer/dnd'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { Chevron, FolderTreeItem, TreeSkeleton } from '@/components/explorer/FolderTreeItem'
import {
  FolderTreeContext,
  onRowClick,
  ROOT_KEY,
  rowClass,
  useFolderTree,
  useHoverExpand,
  useSortedFolders,
  useTabStop,
  type FolderTreeContextValue,
} from '@/components/explorer/folderTreeShared'
import { fileKindIcon } from '@/components/ui/FileIcon'
import { ErrorState } from '@/components/ui/ErrorState'
import { useTopLevelFolders } from '@/hooks/useFolders'
import { useDirection } from '@/hooks/useDirection'
import { useWorkspaces } from '@/hooks/useWorkspaces'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'

// The folder tree of the explorer card (spec §3.2): the workspace and its folders as an ARIA tree
// with one tab stop, and the other workspaces below it. It reads the explorer's context, loads the
// top level through the data hook's own hook and each open folder's children under
// `['folders', workspace, folderId]`, so a folder is never fetched twice.

/** At most this many other workspaces are listed; "All workspaces" is the way to the rest. */
const OTHER_WORKSPACES = 8

const treeItemOf = (el: EventTarget | null, tree: HTMLElement | null): HTMLElement | null =>
  el instanceof HTMLElement && el.getAttribute('role') === 'treeitem' && tree?.contains(el) ? el : null

/**
 * The workspace's own item (level 1): the root of the tree. Its drop target is the workspace's root
 * FOLDER; with that folder unknown (the top-level list failed) it takes no drop at all.
 */
function WorkspaceItem({ name, loading, children, hasFolders }: { name: string; loading: boolean; hasFolders: boolean; children: ReactNode }) {
  const { data } = useExplorer()
  const tree = useFolderTree()
  const open = tree.expanded.has(ROOT_KEY)
  const expandable = loading || hasFolders
  const nameId = useId()

  const rootFolderId = data.rootFolder?.id
  const target: DropData | null = rootFolderId ? { root: true, folderId: rootFolderId } : null
  const { setNodeRef, state: dropState } = useDropTarget(target)
  useHoverExpand(dropState !== null, ROOT_KEY, expandable)
  const tabIndex = useTabStop(ROOT_KEY)
  const current = tree.openId === null

  return (
    <li
      role="treeitem"
      aria-level={1}
      aria-expanded={expandable ? open : undefined}
      aria-current={current ? 'location' : undefined}
      aria-labelledby={nameId}
      tabIndex={tabIndex}
      data-tree-key={ROOT_KEY}
      className="m-0 list-none outline-none"
    >
      <div ref={setNodeRef} className={cn(rowClass(current, dropState), 'gap-1.5 ps-1 pe-2')} onClick={onRowClick(() => tree.pick(null))}>
        {expandable ? (
          <Chevron open={open} toggle={() => tree.setOpen(ROOT_KEY, !open)} />
        ) : (
          <span aria-hidden="true" className="size-4 shrink-0" />
        )}
        <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
        <span id={nameId} data-tree-name="" dir="auto" title={isolate(name)} className="min-w-0 flex-1 truncate">
          {name}
        </span>
      </div>
      {open && expandable && children}
    </li>
  )
}

/** Links to the workspaces other than this one, then to all of them. */
function OtherWorkspaces({ onPicked }: { onPicked?: () => void }) {
  const { t } = useTranslation('common')
  const { workspaceId } = useExplorer()
  const workspaces = useWorkspaces()
  const labelId = useId()
  const others = useMemo(() => (workspaces.data ?? []).filter((w) => w.id !== workspaceId).slice(0, OTHER_WORKSPACES), [workspaces.data, workspaceId])
  const WorkspaceGlyph = fileKindIcon('workspace')
  const link = 'flex h-8 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground'

  return (
    <div>
      <p id={labelId} className="m-0 flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
        {t('explorer.tree.other')}
      </p>
      <ul aria-labelledby={labelId} className="m-0 flex list-none flex-col gap-0.5 p-0">
        {others.map((w) => (
          <li key={w.id}>
            <Link to="/workspaces/$workspaceId" params={{ workspaceId: w.id }} className={link} onClick={onPicked}>
              <WorkspaceGlyph aria-hidden="true" className="size-4 shrink-0" />
              <span dir="auto" title={isolate(w.name)} className="min-w-0 truncate">
                {w.name}
              </span>
            </Link>
          </li>
        ))}
        <li>
          <Link to="/workspaces" className={cn(link, 'ps-8')} onClick={onPicked}>
            {t('explorer.tree.all')}
          </Link>
        </li>
      </ul>
    </div>
  )
}

/**
 * The folders of the open workspace, and a way to the others. `onPicked` runs when a folder or a
 * workspace has been chosen (a sheet that holds the tree closes on it).
 *
 * Keys, with focus on an item (anything that does not come from one of the tree's own items is left alone):
 * Up and Down move through the visible items, Home and End to the first and the last; the arrow that
 * points the way the text reads (Right, or Left in Arabic) opens a closed item or moves to its first
 * subfolder, and the other one closes an open item or moves to its parent; Enter and Space open the folder;
 * Backspace and Alt+Up go up a folder.
 */
export function FolderTree({ className, onPicked }: { className?: string; onPicked?: () => void }) {
  const { t } = useTranslation('common')
  const dir = useDirection()
  const { workspaceId, search, data, history } = useExplorer()
  const treeRef = useRef<HTMLUListElement>(null)
  const thisId = useId()

  const openId = search.folder ?? null
  // The tree says a list that failed itself (its error row), so the client's own toast is off.
  const topLevel = useTopLevelFolders(workspaceId, { suppressErrorToast: true })
  const folders = useSortedFolders(topLevel.folders)

  // Open at the start: the workspace and every ancestor of the open folder. The ancestors can arrive
  // after the tree does, so each new chain opens as well; one the user has closed stays closed until then.
  const ancestorKey = data.ancestors.map((a) => a.id).join('\n')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([ROOT_KEY, ...data.ancestors.map((a) => a.id)]))
  const [revealed, setRevealed] = useState(ancestorKey)
  if (revealed !== ancestorKey) {
    setRevealed(ancestorKey)
    if (ancestorKey !== '') setExpanded((prev) => new Set([...prev, ...ancestorKey.split('\n')]))
  }
  const setOpen = useCallback((key: string, open: boolean) => {
    setExpanded((prev) => {
      if (prev.has(key) === open) return prev
      const next = new Set(prev)
      if (open) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  // The tab stop starts at the open folder (or the workspace) and follows focus. It also follows the
  // location when the folder changes from outside the tree (the list, the path): Tab then enters at
  // the open folder. A change made from the tree leaves it where the user's focus is.
  const [stop, setStop] = useState(openId ?? ROOT_KEY)
  const [stopPresent, setStopPresent] = useState(false)
  const [focusInside, setFocusInside] = useState(false)
  const [seenOpenId, setSeenOpenId] = useState(openId)
  if (seenOpenId !== openId) {
    setSeenOpenId(openId)
    if (!focusInside) setStop(openId ?? ROOT_KEY)
  }

  const pick = useCallback(
    (folderId: string | null) => {
      history.go(folderId)
      onPicked?.()
    },
    [history, onPicked],
  )

  const context = useMemo<FolderTreeContextValue>(
    () => ({ workspaceId, openId, expanded, setOpen, stop, stopPresent, setStopPresent, pick }),
    [workspaceId, openId, expanded, setOpen, stop, stopPresent, pick],
  )

  const onFocus = (e: FocusEvent<HTMLUListElement>) => {
    const item = treeItemOf(e.target, treeRef.current)
    if (!item?.dataset.treeKey) return
    setFocusInside(true)
    setStop(item.dataset.treeKey)
  }
  const onBlur = (e: FocusEvent<HTMLUListElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusInside(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const tree = treeRef.current
    const el = treeItemOf(e.target, tree)
    if (!tree || !el?.dataset.treeKey) return
    // Shortcuts of the browser and of the system, and Shift's variants, are not the tree's.
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    const key = el.dataset.treeKey
    const items = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'))
    const index = items.indexOf(el)
    const focusAt = (i: number) => items[Math.min(Math.max(i, 0), items.length - 1)]?.focus()
    const expansion = el.getAttribute('aria-expanded')
    const opening = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    const closing = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft'

    // Whatever the tree does to the location, its caller (a sheet) is done: it closes.
    const up = () => {
      history.up()
      onPicked?.()
    }
    if (e.altKey) {
      if (e.key !== 'ArrowUp') return
      up()
    } else if (e.key === 'ArrowDown') focusAt(index + 1)
    else if (e.key === 'ArrowUp') focusAt(index - 1)
    else if (e.key === 'Home') focusAt(0)
    else if (e.key === 'End') focusAt(items.length - 1)
    else if (e.key === opening) {
      if (expansion === 'false') setOpen(key, true)
      else if (expansion === 'true') el.querySelector<HTMLElement>(':scope > [role="group"] > [role="treeitem"]')?.focus()
    } else if (e.key === closing) {
      if (expansion === 'true') setOpen(key, false)
      else el.parentElement?.closest<HTMLElement>('[role="treeitem"]')?.focus()
    } else if (e.key === 'Enter' || e.key === ' ') pick(key === ROOT_KEY ? null : key)
    else if (e.key === 'Backspace') up()
    else return
    e.preventDefault()
  }

  return (
    <nav aria-label={t('explorer.tree.folders')} className={cn('flex w-[232px] flex-none flex-col gap-4 overflow-y-auto border-e px-2 py-2.5', className)}>
      <div>
        <p id={thisId} className="m-0 flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
          {t('explorer.tree.this_workspace')}
        </p>
        {/* A refetch that fails keeps the folders it already has. */}
        {topLevel.isError && topLevel.folders === undefined ? (
          <ErrorState size="sm" message={t('explorer.tree.error')} onRetry={topLevel.refetch} />
        ) : (
          <FolderTreeContext.Provider value={context}>
            <ul
              ref={treeRef}
              role="tree"
              aria-labelledby={thisId}
              aria-busy={topLevel.isPending ? true : undefined}
              className="m-0 list-none p-0"
              onFocus={onFocus}
              onBlur={onBlur}
              onKeyDown={onKeyDown}
            >
              <WorkspaceItem
                name={data.workspace?.name || t('explorer.files')}
                loading={topLevel.isPending}
                hasFolders={folders.length > 0}
              >
                <ul role="group" className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                  {topLevel.isPending ? (
                    <TreeSkeleton count={4} indent={28} />
                  ) : (
                    folders.map((f) => <FolderTreeItem key={f.id} folder={f} depth={0} />)
                  )}
                </ul>
              </WorkspaceItem>
            </ul>
          </FolderTreeContext.Provider>
        )}
      </div>
      <OtherWorkspaces onPicked={onPicked} />
    </nav>
  )
}
