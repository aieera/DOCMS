// Drag-and-drop primitives of the files explorer: dnd-kit wrappers kept here so the rows, tiles,
// tree and crumbs stay readable, and the one pure rule that says where a drag may land.
//
// The whole item drags (no grip): the pointer sensor's distance constraint (see `useExplorerDnd`)
// keeps click-to-select and double-click-to-open working. A row or a tile carries the drag ref
// itself (`useDragSource`), because a `<tr>` or a `role="option"` element cannot be wrapped in a
// `<div>`.
import { createContext, useContext, useId, useMemo, type ReactNode } from 'react'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/cn'

import { commandState } from './commandMatrix'
import type { ExplorerItem } from './explorerItem'

/** What a drag source carries: the item it is, in the shape the overlay and the sensors need. */
export type DragData = { key: string; kind: 'doc' | 'folder'; id: string; label: string }

/**
 * Where a drag may land. `root` marks the workspace-root targets (the root crumb, the tree root):
 * they stand for the workspace's root folder, whose id the consumer puts in `folderId` (or leaves
 * `null`, and the drop resolves it).
 */
export type DropData = { folderId: string | null; root?: boolean }

/** The drag in flight: the items it moves (the whole selection, or the one item), and its overlay text. */
export type ActiveDrag = { items: ExplorerItem[]; label: string; count: number }

/**
 * What the drop targets need to judge a drag, as the drop itself will: the drag in flight, the open
 * folder (where the dragged items sit), the workspace's root folder (what a root target stands for)
 * and the user's role (the command matrix asks). Provided by the explorer's provider, read here, so
 * this module never imports it.
 */
export type DndRules = { activeDrag: ActiveDrag | null; cwdId: string | null; rootFolderId: string | null; manage: boolean }

export const DndRulesContext = createContext<DndRules>({ activeDrag: null, cwdId: null, rootFolderId: null, manage: false })

/**
 * Whether `drag` may be dropped on `target`, with `cwdId` the folder the items sit in. Refused:
 * no drag; a target that is no folder; a dragged folder onto itself; and anything onto the folder
 * it is already in. A folder onto one of its own descendants is for the server to refuse: the
 * client does not know the tree below it, and the move reports and rolls back.
 */
export function isDropAllowed(drag: ActiveDrag | null, target: DropData, cwdId: string | null): boolean {
  if (!drag) return false
  if (!target.root && target.folderId === null) return false
  if (target.folderId === null) return true
  if (target.folderId === cwdId) return false
  return !drag.items.some((item) => item.kind === 'folder' && item.id === target.folderId)
}

/** What a drop on a target comes to: the items move; the target refuses them (silently: the ring said so); or the command matrix blocks the move and says why. */
export type DropVerdict = 'move' | 'refused' | 'blocked'

/**
 * The folder a target stands for: the root crumb and the tree root stand for the workspace's root
 * folder, whatever id they carried; any other target is the folder it names. `null`: unknown.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function dropFolderId(target: DropData, rootFolderId: string | null): string | null {
  return target.root ? rootFolderId : target.folderId
}

/**
 * The one verdict on a drop: for the drop itself, for what is announced while the drag is over the
 * target, and for the ring the target draws. All three ask this and cannot disagree. A drop moves
 * only when BOTH rules agree: where the items may go (`isDropAllowed`, with the root target resolved
 * to `rootFolderId`) and the command matrix's Move (`blocked`: legal hold, with the reason in the
 * matrix; `refused`: the command is off).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function dropVerdict(
  drag: ActiveDrag | null,
  target: DropData,
  ctx: { rootFolderId: string | null; cwdId: string | null; manage: boolean },
): DropVerdict {
  const folderId = dropFolderId(target, ctx.rootFolderId)
  if (!drag || folderId === null) return 'refused'
  if (!isDropAllowed(drag, { ...target, folderId }, ctx.cwdId)) return 'refused'
  const state = commandState('move', drag.items, { manage: ctx.manage, hasRoot: ctx.rootFolderId !== null })
  if (!state.enabled) return 'refused'
  return state.block ? 'blocked' : 'move'
}

type Listeners = Record<string, (e: unknown) => void>

// Dialogs/menus opened from a row's children render through React portals, so their events bubble
// through the REACT tree into these listeners while their DOM nodes live under document.body.
// dnd-kit's keyboard activator preventDefault()s Space/Enter ("start drag"), which ate those keys
// inside every dialog opened from an item (QA SD-03: a document could not be renamed with spaces),
// and a pointerdown in a portal would arm a drag from outside the item. Only events whose target is
// a real DOM descendant of the item activate.
function guardPortalEvents(listeners: Record<string, unknown> | undefined): Listeners {
  return Object.fromEntries(
    Object.entries(listeners ?? {}).map(([name, handler]) => [
      name,
      (e: unknown) => {
        const event = e as { currentTarget: HTMLElement; target: EventTarget }
        if (event.currentTarget.contains(event.target as Node)) (handler as (e: unknown) => void)(e)
      },
    ]),
  )
}

function dragDataOf(item: ExplorerItem): DragData {
  return { key: item.key, kind: item.kind === 'file' ? 'doc' : 'folder', id: item.id, label: item.name }
}

/**
 * Makes `item` draggable. Put `setNodeRef` on the element that is the item (a row, a tile) and
 * spread `listeners` on it; `isDragging` is for the dim. The listeners are those of the sensors the
 * `DndContext` uses, each wrapped so that an event from a portal child (a dialog or menu opened
 * from the item) does not reach them. No dnd-kit attributes are returned: a row keeps its own
 * role and tab stop.
 */
export function useDragSource(item: ExplorerItem): {
  setNodeRef(el: HTMLElement | null): void
  listeners: Listeners
  isDragging: boolean
} {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: item.key, data: dragDataOf(item) })
  const guarded = useMemo(() => guardPortalEvents(listeners), [listeners])
  return { setNodeRef, listeners: guarded, isDragging }
}

/**
 * Makes an element a drop target for `target` (`null`: not a target at all, the hook is still
 * called so the order of hooks does not change). `state` is `'valid'` or `'invalid'` only while a
 * drag hovers it, judged by `dropVerdict` against the rules in `DndRulesContext`: `'valid'` is
 * exactly the drop that moves, and `'invalid'` is one that is refused or blocked (a drag under
 * legal hold shows the refused ring, as dropping it would say why not). `null` otherwise.
 * Each use is its own droppable, so the same folder may be a target in the list, the tree and the crumbs.
 */
export function useDropTarget(target: DropData | null): {
  setNodeRef(el: HTMLElement | null): void
  state: 'valid' | 'invalid' | null
} {
  const { activeDrag, cwdId, rootFolderId, manage } = useContext(DndRulesContext)
  const id = useId()
  const { setNodeRef, isOver } = useDroppable({ id: `drop:${id}`, data: target ?? undefined, disabled: target === null })
  const state = !isOver || !target ? null : dropVerdict(activeDrag, target, { rootFolderId, cwdId, manage }) === 'move' ? 'valid' : 'invalid'
  return { setNodeRef, state }
}

const RING_VALID = 'ring-2 ring-primary ring-offset-2 ring-offset-background'
const RING_INVALID = 'ring-2 ring-destructive cursor-not-allowed'

/**
 * A drop target around something that is not a row (a crumb): a span that draws the ring while a
 * drag hovers it, primary when the drop is accepted and destructive when it is refused.
 */
export function DroppableFolder({ target, children, className }: { target: DropData; children: ReactNode; className?: string }) {
  const { setNodeRef, state } = useDropTarget(target)
  return (
    <span
      ref={setNodeRef}
      data-drop-target=""
      className={cn('rounded-md transition-shadow', state === 'valid' && RING_VALID, state === 'invalid' && RING_INVALID, className)}
    >
      {children}
    </span>
  )
}

/** The floating preview under the cursor: the name of the one item dragged, or "N items". */
export function DragOverlayContent({ label, count }: { label: string; count: number }) {
  const { t } = useTranslation()
  return (
    <div className="pointer-events-none rounded-lg bg-card px-3 py-2 text-sm font-medium shadow-md">
      {count > 1 ? t('explorer.drag.count', { count }) : <bdi>{label}</bdi>}
    </div>
  )
}
