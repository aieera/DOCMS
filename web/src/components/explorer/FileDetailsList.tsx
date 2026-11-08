import type { SortingState, Updater } from '@tanstack/react-table'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { isExplorerSort, withoutKeys, type ExplorerItem, type ExplorerSort } from '@/components/explorer/explorerItem'
import { explorerColumns } from '@/components/explorer/explorerColumns'
import { ExplorerRow } from '@/components/explorer/ExplorerRow'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { LoadMoreFooter } from '@/components/explorer/LoadMoreFooter'
import { useFocusAcrossWindowing } from '@/components/explorer/useFocusAcrossWindowing'
import { DataTable } from '@/components/ui/DataTable'
import { scrollParent } from '@/hooks/explorer/useLoadMoreSentinel'
import { can } from '@/lib/capabilities'

// The Details view: SP1's DataTable with the explorer's columns and rows (spec §3.2).

/** Compact density: rows 42px, the sticky header 36px. */
const ROW_HEIGHT = 42
const HEAD_HEIGHT = 36
const VIRTUALIZE = { threshold: 200, rowHeight: ROW_HEIGHT, overscan: 10 }
/** What the table says for no rows: nothing. An empty folder and an empty search are the card's states, never the table's "No results.". */
const NO_ROWS = <></>

/** Name, Modified and Size sort (the server sorts documents, the data hook folders); Type once the server can. */
function sortable(id: ExplorerSort): boolean {
  return id !== 'type' || can('files.sortByType')
}

/**
 * `items` as the page draws them (the provider's `visibleItems`; an item a move is hiding is left
 * out here too). Sorting is the server's, so the table shows the order it is given and a header
 * click asks the view to sort. The list is a grid with one roving tab stop. The next page loads
 * from the last row (see `ExplorerRow`); the footer is the button that does the same by hand.
 *
 * `loading` draws the loading state while the page's own `isLoading` is off: the card has no rows to
 * show and has not yet decided what an empty list says (its empty states are `ListStates`). The
 * table's own "No results." is never right here, so it says nothing.
 */
export function FileDetailsList({ items, loading = false }: { items: ExplorerItem[]; loading?: boolean }) {
  const { t } = useTranslation('common')
  const { data, selection, view, actions, registerScroller } = useExplorer()
  const { setSort, sort, dir } = view
  const rootRef = useRef<HTMLDivElement>(null)

  const { movingKeys } = actions
  const rows = useMemo(() => withoutKeys(items, movingKeys), [items, movingKeys])
  // DataTable windows its rows past the threshold (it draws the rows themselves while it loads).
  const isLoading = data.isLoading || loading
  const focusTracking = useFocusAcrossWindowing(!isLoading && rows.length > VIRTUALIZE.threshold)
  const columns = useMemo(() => explorerColumns({ t, sortable }), [t])
  const sorting = useMemo<SortingState>(() => [{ id: sort, desc: dir === 'desc' }], [sort, dir])

  // The view decides the direction (a new column starts in its natural one, the same column flips),
  // so only the column matters here: the first of the new state, else the one that is sorted already.
  const onSortingChange = useCallback(
    (updater: Updater<SortingState>) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      const id = next[0]?.id
      setSort(isExplorerSort(id) ? id : sort)
    },
    [sorting, setSort, sort],
  )

  // Rows outside the virtualiser's window are not in the DOM: the page asks this to bring one in.
  // The box that scrolls is the nearest scrolling ancestor of a painted row.
  useEffect(() => {
    registerScroller((index) => {
      const root = rootRef.current
      const anchor = root?.querySelector('[data-explorer-key]') ?? root?.querySelector('table')
      const box = anchor ? scrollParent(anchor) : null
      if (box) box.scrollTop = Math.max(0, HEAD_HEIGHT + index * ROW_HEIGHT - box.clientHeight / 2)
    })
    return () => registerScroller(null)
  }, [registerScroller])

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col" {...focusTracking}>
      <DataTable<ExplorerItem>
        aria-label={t('explorer.files')}
        columns={columns}
        data={rows}
        density="compact"
        frame="none"
        maxHeight="100%"
        className="flex min-h-0 flex-1 flex-col"
        getRowId={(item) => item.key}
        getRowTestId={(item) => `explorer-row-${item.id}`}
        RowComponent={ExplorerRow}
        manualSorting
        sorting={sorting}
        onSortingChange={onSortingChange}
        isLoading={isLoading}
        emptyState={NO_ROWS}
        rowFocus={{ activeId: selection.activeKey ?? rows[0]?.key ?? null, onActiveChange: selection.setActive }}
        virtualize={VIRTUALIZE}
        selection={{
          selected: selection.selected,
          rowLabel: (item) => item.name,
          onChange: (next, { id, shiftKey }) => {
            if (id) selection.toggle(id, shiftKey)
            // Select all: the header box was ticked or cleared. A selection can hold an item a
            // move is hiding, so "anything left" is judged among the rows shown.
            else if (rows.some((item) => next.has(item.key))) selection.selectAll()
            else selection.clear()
          },
        }}
        footer={data.hasNextPage ? <LoadMoreFooter /> : undefined}
      />
    </div>
  )
}
