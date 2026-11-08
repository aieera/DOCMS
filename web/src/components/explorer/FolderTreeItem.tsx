import { useId, type CSSProperties } from 'react'
import { ChevronDown, Folder as FolderIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useDropTarget, type DropData } from '@/components/explorer/dnd'
import { num, toFolderItem } from '@/components/explorer/explorerItem'
import {
  onRowClick,
  rowClass,
  useFolderTree,
  useHoverExpand,
  useSortedFolders,
  useTabStop,
} from '@/components/explorer/folderTreeShared'
import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { Button } from '@/components/ui/shadcn/button'
import { Skeleton } from '@/components/ui/Skeleton'
import { useFolders } from '@/hooks/useFolders'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import type { Folder } from '@/types/api'

// The folder tree's items (spec §3.2): one folder of the tree and its lazily loaded subfolders, with
// the two small parts the workspace row (in FolderTree) draws too. What the items share with the tree
// (which are open, which is the tab stop, how a folder is opened) is in `folderTreeShared`; an item
// carries no state of its own but a drag hovering it.

/**
 * The open/closed arrow: a mouse-only toggle (the keyboard has the arrow keys, and a control inside
 * a tree item would be a second tab stop). It takes focus for the item it belongs to, so that closing
 * an item never strands focus on a descendant that has just gone. Its target is bigger than its
 * glyph (the row's whole height, 4px to each side) through a pseudo-element, so the glyph stays put.
 */
export function Chevron({ open, toggle, className, style }: { open: boolean; toggle(): void; className?: string; style?: CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      data-tree-chevron=""
      className={cn(
        'relative flex size-4 shrink-0 items-center justify-center text-muted-foreground',
        'before:absolute before:-inset-x-1 before:-inset-y-2',
        className,
      )}
      style={style}
      onClick={(e) => {
        e.stopPropagation()
        e.currentTarget.closest<HTMLElement>('[role="treeitem"]')?.focus()
        toggle()
      }}
    >
      {open ? <ChevronDown className="size-4" /> : <DirectionalIcon name="ChevronRight" className="size-4" />}
    </span>
  )
}

/** The rows of a list that is on its way: they hold its place, and say nothing. */
export function TreeSkeleton({ count, indent }: { count: number; indent: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} role="none" aria-hidden="true" data-testid="folder-tree-skeleton" style={{ paddingInlineStart: indent }}>
          <Skeleton className="h-8 rounded-lg" />
        </li>
      ))}
    </>
  )
}

/**
 * The subfolders of `parent`, loaded when the item opens (the key is the data hook's: `['folders',
 * workspace, parent]`) and gone with it when it closes, so opening it again asks again after a failure.
 */
function FolderTreeChildren({ parent, depth }: { parent: Folder; depth: number }) {
  const { t } = useTranslation('common')
  const tree = useFolderTree()
  const children = useFolders(tree.workspaceId, parent.id, { suppressErrorToast: true })
  const folders = useSortedFolders(children.data)
  const indent = 28 + 16 * depth

  if (children.isPending) {
    return (
      <ul role="group" aria-busy="true" className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
        <TreeSkeleton count={2} indent={indent} />
      </ul>
    )
  }
  // A refresh that fails keeps the subfolders it already has.
  if (children.isError && children.data === undefined) {
    return (
      <ul role="group" className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
        <li role="none" className="flex min-h-8 items-center gap-2 pe-2 text-xs text-muted-foreground" style={{ paddingInlineStart: indent }}>
          <span className="min-w-0 flex-1">{t('explorer.tree.error')}</span>
          {/* Pointer only: the keyboard asks again by closing the item and opening it. */}
          <Button type="button" variant="ghost" size="sm" tabIndex={-1} className="h-6 px-2 text-xs" onClick={() => void children.refetch()}>
            {t('actions.retry')}
          </Button>
        </li>
      </ul>
    )
  }
  if (folders.length === 0) return null
  return (
    <ul role="group" className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
      {folders.map((f) => (
        <FolderTreeItem key={f.id} folder={f} depth={depth} />
      ))}
    </ul>
  )
}

/**
 * One folder of the tree. `depth` 0 is a top-level folder, which is level 2 (the workspace is
 * level 1). The row is the drop target and the click target; the `li` is the focus stop and holds
 * the subfolders, so the item is named after its row alone and described by its count.
 */
export function FolderTreeItem({ folder, depth }: { folder: Folder; depth: number }) {
  const { t } = useTranslation('common')
  const tree = useFolderTree()
  const nameId = useId()
  const countId = useId()
  const { itemCount } = toFolderItem(folder)
  // Two server keys exist for the subfolder count (see types/api.ts).
  const expandable = num(folder.child_folder_count ?? folder.children_count) > 0
  const open = expandable && tree.expanded.has(folder.id)
  const current = tree.openId === folder.id

  const target: DropData = { folderId: folder.id }
  const { setNodeRef, state: dropState } = useDropTarget(target)
  useHoverExpand(dropState !== null, folder.id, expandable)
  const tabIndex = useTabStop(folder.id)

  // The arrow sits in the column before the folder icon, which stays where the workspace's icon is.
  const indent = 28 + 16 * depth
  return (
    <li
      role="treeitem"
      aria-level={depth + 2}
      aria-expanded={expandable ? open : undefined}
      aria-current={current ? 'location' : undefined}
      aria-labelledby={nameId}
      aria-describedby={countId}
      tabIndex={tabIndex}
      data-tree-key={folder.id}
      className="relative m-0 list-none outline-none"
    >
      <div
        ref={setNodeRef}
        className={cn(rowClass(current, dropState), 'gap-2 pe-2')}
        style={{ paddingInlineStart: indent }}
        onClick={onRowClick(() => tree.pick(folder.id))}
      >
        {expandable && (
          <Chevron
            open={open}
            toggle={() => tree.setOpen(folder.id, !open)}
            className="absolute top-2"
            style={{ insetInlineStart: indent - 20 }}
          />
        )}
        <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span id={nameId} data-tree-name="" dir="auto" title={isolate(folder.name)} className="min-w-0 flex-1 truncate">
          {folder.name}
        </span>
        {/* The item is described by its count with the unit; the number on screen is the visual form of that. */}
        <span id={countId} className="shrink-0">
          <span aria-hidden="true" data-tree-count="" className="text-xs font-normal tabular-nums text-muted-foreground">
            {formatNumber(itemCount)}
          </span>
          <span className="sr-only">{t('explorer.status.items', { count: itemCount })}</span>
        </span>
      </div>
      {open && <FolderTreeChildren parent={folder} depth={depth + 1} />}
    </li>
  )
}
