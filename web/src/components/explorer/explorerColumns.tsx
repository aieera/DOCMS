import type { ColumnDef } from '@tanstack/react-table'
import type { TFunction } from 'i18next'

import { ModifiedCell, NameCell, SizeCell, StatusCell, TypeCell } from '@/components/explorer/ExplorerCells'
import { extOf, type ExplorerItem, type ExplorerSort } from '@/components/explorer/explorerItem'

// The Details view's columns (spec §3.2): Name, Status, Modified, Type, Size. Their cells are
// module-level components (`ExplorerCells`), so this function can be memoised by its caller on
// `[t, sortable]` and the cells never remount.

/**
 * The columns, with the header texts in the language of `t`. `sortable(id)` says which of the three
 * sort columns (and Type, while the server cannot sort by it) are sort buttons; Status never is.
 * Status and Type drop out below 680px of list width and Modified below 440px (the cells carry
 * `data-col`; DataTable hides them by container query).
 */
export function explorerColumns(p: { t: TFunction; sortable: (id: ExplorerSort) => boolean }): ColumnDef<ExplorerItem, unknown>[] {
  const { t, sortable } = p
  // The accessors give the table a value per column (it will not offer a sort button on a column
  // that has none); the order itself is the caller's (`manualSorting`). One sort key at a time:
  // with multi-sort on, a Shift click would add a second key and the first one would win.
  return [
    { id: 'name', header: t('explorer.col.name'), accessorFn: (item) => item.name, cell: NameCell, enableSorting: sortable('name'), enableMultiSort: false },
    {
      id: 'status',
      header: t('explorer.col.status'),
      accessorFn: (item) => (item.kind === 'file' ? item.doc.lifecycle_state : ''),
      cell: StatusCell,
      enableSorting: false,
      enableMultiSort: false,
      meta: { width: '108px', hideBelowContainer: 680 },
    },
    {
      id: 'modified',
      header: t('explorer.col.modified'),
      accessorFn: (item) => item.modified ?? '',
      cell: ModifiedCell,
      enableSorting: sortable('modified'),
      enableMultiSort: false,
      meta: { width: '112px', hideBelowContainer: 440 },
    },
    {
      id: 'type',
      header: t('explorer.col.type'),
      accessorFn: (item) => extOf(item),
      cell: TypeCell,
      enableSorting: sortable('type'),
      enableMultiSort: false,
      meta: { width: '64px', hideBelowContainer: 680 },
    },
    {
      id: 'size',
      header: t('explorer.col.size'),
      accessorFn: (item) => (item.kind === 'folder' ? item.itemCount : item.size),
      cell: SizeCell,
      enableSorting: sortable('size'),
      enableMultiSort: false,
      meta: { width: '80px', align: 'end' },
    },
  ]
}
