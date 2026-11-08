import { cn } from '@/lib/cn'
import { useLoadMoreSentinel } from '@/hooks/explorer/useLoadMoreSentinel'

import type { DataTableRowProps } from '@/components/ui/DataTable'
import type { ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { ItemContextMenu } from '@/components/explorer/ItemContextMenu'
import { useItemInteractions } from '@/components/explorer/useItemInteractions'

/** How far below the list the last row starts loading the next page: 20 rows of 42px. */
const LOAD_MORE_MARGIN_PX = 840

/**
 * A row of the Details view, as DataTable's `RowComponent`: its own `<tr>` (with everything
 * DataTable put on it: test id, `aria-selected`, the roving `tabIndex`, `onFocus`) made an item.
 * It is selectable and openable by the mouse, a drag source, a drop target when it is a folder, and
 * the anchor of the item's context menu. It is focusable (DataTable's `rowFocus`), which is what a
 * context menu, or a dialog opened from it, hands focus back to.
 *
 * The last row also carries the list's load-more sentinel while more pages exist: DataTable draws
 * its footer outside the box that scrolls, so a footer could not tell when the list's end is near.
 */
export function ExplorerRow(props: DataTableRowProps<ExplorerItem>) {
  const { row: item, index, selected: _selected, children, className, onClick: rowClick, ...tr } = props
  const { data, visibleItems } = useExplorer()

  const carriesSentinel = data.hasNextPage && index === visibleItems.length - 1
  const sentinel = useLoadMoreSentinel({
    // Not while the list has an error: a page that failed would be asked for again the moment the
    // new observer reports the row in range, and again after that. "Load more files" is the retry.
    enabled: carriesSentinel && !data.isFetchingNextPage && !data.error,
    onLoad: data.fetchNextPage,
    marginPx: LOAD_MORE_MARGIN_PX,
  })
  const { setNodeRef, props: itemProps, className: itemClassName } = useItemInteractions(item, carriesSentinel ? sentinel : null)
  const { onClick, onDoubleClick, ...handlers } = itemProps

  return (
    <ItemContextMenu item={item}>
      <tr
        {...tr}
        {...handlers}
        ref={setNodeRef}
        className={cn(className, itemClassName)}
        onClick={(e) => {
          rowClick?.(e)
          onClick(e)
        }}
        // DataTable's checkbox cell stops a click but not a double click, and it is the one cell
        // without a column (`data-col`): a double click on its padding belongs to the control's
        // cell, not to the item.
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('td')?.hasAttribute('data-col') !== false) onDoubleClick(e)
        }}
      >
        {children}
      </tr>
    </ItemContextMenu>
  )
}
