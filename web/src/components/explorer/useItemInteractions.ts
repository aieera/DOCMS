import { useCallback, type MouseEvent } from 'react'

import { useDragSource, useDropTarget } from '@/components/explorer/dnd'
import type { ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { cn } from '@/lib/cn'

// What a row (Details) and a tile (Tiles) do the same way: click to select, double-click to open,
// a secondary click that selects before the menu opens, being dragged, and (for a folder) being
// dropped on. One hook, so the two views cannot drift apart.

/**
 * Controls inside an item that act on their own: a click or double-click on one is not a click on
 * the item. `[data-item-control]` marks one that is none of those elements (a tile's checkbox is an
 * `aria-hidden` span).
 */
const OWN_CONTROLS = 'button, input, a, [role="checkbox"], [data-item-control]'

export type ItemInteractions = {
  /** The `ref` of the element that is the item: the drag source and the drop target. Stable until `extraRef` changes. */
  setNodeRef: (el: HTMLElement | null) => void
  /** Spread on that element: `data-explorer-key`, the mouse handlers and the drag listeners. */
  props: {
    'data-explorer-key': string
    onClick(e: MouseEvent<HTMLElement>): void
    onDoubleClick(e: MouseEvent<HTMLElement>): void
    onContextMenu(e: MouseEvent<HTMLElement>): void
  } & Record<string, unknown>
  /** The item dims while it is dragged, and a folder that a drag hovers draws a ring that says whether it would take the drop. */
  className: string
}

/**
 * The interactions of `item`, from the explorer's context. The hook does not set a tab stop: a row's
 * roving `tabIndex` comes from DataTable's `rowFocus`, and a tile owns its own.
 * - Click: the selection's `click` (Ctrl/⌘ toggles, Shift extends). A click that comes from a control
 *   inside the item (its checkbox) is that control's own business.
 * - Double-click: opens the item (a folder in the explorer, a file in the viewer), except from a control.
 * - Secondary click: selects the item alone unless it is selected already, so the menu acts on what it is on.
 * - Drag: the whole item is the handle (the pointer sensor's distance keeps clicks working).
 * - Drop: a folder is a target for its own id; a file is none.
 *
 * `extraRef` is merged into `setNodeRef` (the last row's load-more sentinel). Keep its identity stable: a
 * ref that changes each render is detached and attached again on every render.
 */
export function useItemInteractions(item: ExplorerItem, extraRef?: ((el: Element | null) => void) | null): ItemInteractions {
  const { selection, openItem } = useExplorer()
  const drag = useDragSource(item)
  const drop = useDropTarget(item.kind === 'folder' ? { folderId: item.id } : null)

  const setDrag = drag.setNodeRef
  const setDrop = drop.setNodeRef
  const setNodeRef = useCallback(
    (el: HTMLElement | null) => {
      setDrag(el)
      setDrop(el)
      extraRef?.(el)
    },
    [setDrag, setDrop, extraRef],
  )

  const fromControl = (e: MouseEvent<HTMLElement>) => {
    const control = (e.target as Element).closest(OWN_CONTROLS)
    return control !== null && e.currentTarget.contains(control)
  }
  const { key } = item
  const { selected, click, selectOnly } = selection

  return {
    setNodeRef,
    props: {
      ...drag.listeners,
      'data-explorer-key': key,
      onClick: (e) => {
        if (!fromControl(e)) click(key, e)
      },
      onDoubleClick: (e) => {
        if (!fromControl(e)) openItem(item)
      },
      onContextMenu: () => {
        if (!selected.has(key)) selectOnly(key)
      },
    },
    className: cn(
      drag.isDragging && 'opacity-40',
      drop.state !== null && 'outline outline-2 -outline-offset-2',
      drop.state === 'valid' && 'outline-primary',
      drop.state === 'invalid' && 'cursor-not-allowed outline-destructive',
    ),
  }
}
