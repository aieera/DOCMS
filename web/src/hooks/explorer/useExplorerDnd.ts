import { useCallback, useInsertionEffect, useMemo, useRef, useState } from 'react'
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type SensorDescriptor,
  type SensorOptions,
} from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'

import { commandState } from '@/components/explorer/commandMatrix'
import { dropFolderId, dropVerdict, type ActiveDrag, type DragData, type DropData, type DropVerdict } from '@/components/explorer/dnd'
import type { ExplorerItem } from '@/components/explorer/explorerItem'
import { notify } from '@/lib/notify'

import type { ExplorerActions } from './useExplorerActions'
import type { ExplorerSelection } from './useExplorerSelection'

// Wires dnd-kit to the explorer's move. The provider hands `sensors` and the three handlers to its
// `DndContext` and `activeDrag` to `DndRulesContext` (the drop targets judge a drop with it). The
// move itself is `actions.move` (hidden at once, batched, with Undo): there is no second path.
//
// A drop moves only when BOTH rules agree: `isDropAllowed` (the target is a folder the items may go
// to) and the command matrix's Move (legal hold). The first refuses silently, because the ring on
// the target already said so (the target judges with the same `dropVerdict`); the second says why,
// like the command bar does.

export type ExplorerDnd = {
  /** The pointer sensor alone, after 6 px of travel: a click still selects and a double-click still opens. No keyboard sensor: Space and Enter belong to the list, and Move is the keyboard way. */
  sensors: SensorDescriptor<SensorOptions>[]
  /** The drag in flight, `null` between drags. */
  activeDrag: ActiveDrag | null
  onDragStart(e: DragStartEvent): void
  onDragEnd(e: DragEndEvent): void
  onDragCancel(): void
}

export type ExplorerDndDeps = {
  /** Every item of the open folder: a drag is looked up here by key. */
  items: ExplorerItem[]
  selection: ExplorerSelection
  move: ExplorerActions['move']
  /** The workspace's root folder: what the root crumb and the tree root stand for. */
  rootFolderId: string | null
  /** The open folder, where the dragged items sit. */
  cwdId: string | null
  /** The user is an owner or admin of the workspace (the command matrix asks; Move does not need it today). */
  manage?: boolean
}

// One object for good: `useSensor` memoises on it, and a new one per render would rebuild the sensors.
const POINTER_OPTIONS = { activationConstraint: { distance: 6 } }

// The one verdict on a drop lives with the drop targets (`dnd.tsx`), which draw their ring from it.
// Re-exported here, where the drop handler and its callers have always found it.
export { dropFolderId, dropVerdict, type DropVerdict }

export function useExplorerDnd(deps: ExplorerDndDeps): ExplorerDnd {
  const { t } = useTranslation()
  const sensors = useSensors(useSensor(PointerSensor, POINTER_OPTIONS))

  // Everything the handlers read, at the moment they are called: they never change identity, so a
  // DndContext that holds them is not rebuilt by every refetch. Written in an insertion effect,
  // which runs before any layout effect of the same commit.
  const live = useRef({ ...deps, t })
  useInsertionEffect(() => {
    live.current = { ...deps, t }
  })

  // The drag is kept in a ref as well as in state: the drop reads the drag that began, and a drop
  // that comes before the render of its start must still find it.
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const setDrag = useCallback((drag: ActiveDrag | null) => {
    dragRef.current = drag
    setActiveDrag(drag)
  }, [])

  const onDragStart = useCallback(
    (e: DragStartEvent) => {
      const data = e.active.data.current as DragData | undefined
      if (!data) return
      const { items, selection } = live.current
      const item = items.find((i) => i.key === data.key)
      if (!item) return
      // A selected item takes the whole selection with it; an unselected one goes alone, and the selection is left as it was.
      const dragged = selection.selected.has(item.key) ? selection.selectedItems : [item]
      setDrag({ items: dragged, label: item.name, count: dragged.length })
    },
    [setDrag],
  )

  const onDragEnd = useCallback(
    (e: DragEndEvent) => {
      const drag = dragRef.current
      setDrag(null)
      const target = e.over?.data.current as DropData | undefined
      if (!drag || !target) return

      const { rootFolderId, cwdId, manage, move, t } = live.current
      const verdict = dropVerdict(drag, target, { rootFolderId, cwdId, manage: manage ?? false })
      if (verdict === 'refused') return
      if (verdict === 'blocked') {
        const block = commandState('move', drag.items, { manage: manage ?? false, hasRoot: rootFolderId !== null }).block
        if (block) notify.info(t(block.key, { count: block.count }))
        return
      }
      const folderId = dropFolderId(target, rootFolderId)
      if (folderId === null) return
      void move(drag.items, folderId)
    },
    [setDrag],
  )

  const onDragCancel = useCallback(() => setDrag(null), [setDrag])

  return useMemo(
    () => ({ sensors, activeDrag, onDragStart, onDragEnd, onDragCancel }),
    [sensors, activeDrag, onDragStart, onDragEnd, onDragCancel],
  )
}
