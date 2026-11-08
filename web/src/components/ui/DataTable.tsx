import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnMeta,
  type OnChangeFn,
  type Row,
  type RowData,
  type SortingState,
} from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { cn } from '@/lib/cn'
import { isolate } from '@/lib/bidi'
import { Checkbox } from './shadcn/checkbox'
import { Skeleton } from './Skeleton'

// Per-column presentation, read from `columnDef.meta`:
//   width         CSS width of the column (header and cells)
//   align         'end' aligns numbers to the inline end, with tabular figures
//   hideBelow     drop the column below the shell (801px) / wide (1181px) viewport
//   hideBelowContainer
//                 drop the column when the table's own width (the scroll wrapper, not the
//                 viewport) is under this many px; for tables beside panes. The wrapper
//                 becomes an inline-size container, so the table must get its width from
//                 its parent (block, or a flex child with flex-1 min-w-0)
//   headerSrOnly  keep the header text for screen readers only (actions column)
declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    width?: string
    align?: 'start' | 'end'
    hideBelow?: 'shell' | 'wide'
    hideBelowContainer?: number
    headerSrOnly?: boolean
  }
}

/**
 * What a `RowComponent` receives: the row, its position in the displayed order, whether
 * it is selected, the cells as `children`, and every attribute DataTable would put on its
 * own `<tr>` (className, data-testid, aria-selected, aria-rowindex, tabIndex, onFocus,
 * onClick, style). The override must render a `<tr>` and spread those attributes on it.
 */
export type DataTableRowProps<T> = {
  row: T
  index: number
  selected: boolean
  children: ReactNode
} & HTMLAttributes<HTMLTableRowElement>

export interface DataTableProps<T> {
  columns: ColumnDef<T, unknown>[]
  data: T[]
  'aria-label'?: string
  /** Visually hidden <caption> naming the table for screen readers. */
  caption?: string
  /** Stable row id. Selection is keyed by it, so pass it whenever `selection` is set. */
  getRowId?: (row: T) => string
  /** Rows are 60 / 52 / 42px tall; the header 40 / 40 / 36px. */
  density?: 'comfortable' | 'regular' | 'compact'
  /** px; the wrapper scrolls sideways below it. */
  minWidth?: number
  /**
   * CSS max-height of the scrolling body (the header cells stick). Without it the page scrolls.
   * With a percentage (`"100%"`) the caller must give the frame a definite height and make it a
   * flex column (`className="flex h-full min-h-0 flex-col"`): otherwise the percentage does not
   * resolve (the body never scrolls, so `virtualize` has nothing to window) or the footer is
   * clipped by the frame's `overflow-hidden`.
   */
  maxHeight?: string
  /**
   * Checkbox column. `selected` holds row ids; `onChange` gets the next set and the
   * row id that was toggled (absent for "Select all") with the click's shiftKey.
   */
  selection?: {
    selected: ReadonlySet<string>
    rowLabel: (row: T) => string
    onChange: (next: Set<string>, e: { id?: string; shiftKey: boolean }) => void
  }
  /** Controlled sort state. Leave it out and the table keeps its own. */
  sorting?: SortingState
  onSortingChange?: OnChangeFn<SortingState>
  /** The caller sorts (server-side): the table shows `data` in the order given. */
  manualSorting?: boolean
  /** Five skeleton rows in place of the rows. */
  isLoading?: boolean
  /** Shown in place of the rows (typically an ErrorState with Retry). */
  error?: ReactNode
  /** Rendered when there are no rows. Defaults to "No results.". */
  emptyState?: ReactNode
  // Optional toolbar rendered above the table inside the same border —
  // typical content: search input, filters, bulk actions. Pass null
  // (or omit) for a plain table.
  toolbar?: ReactNode
  /** Legacy row click; new code links from the primary cell instead. */
  onRowClick?: (row: T) => void
  rowClassName?: (row: T) => string | undefined
  /** `data-testid` per row. */
  getRowTestId?: (row: T) => string
  /** Inside the frame, below the rows (e.g. a "Load more" button). */
  footer?: ReactNode
  /**
   * `card` (default) is the bordered, rounded, shadowed `bg-card` frame; `none` drops
   * that chrome for a table inside another card. Scrolling and the sticky header stay.
   * The frame is `overflow-hidden` in both modes, so a `maxHeight` of `"100%"` needs the
   * frame sized by the caller (see `maxHeight`).
   */
  frame?: 'card' | 'none'
  /**
   * Row override (refs for drag and drop, double-click, a context menu). It gets
   * `DataTableRowProps` and must render a `<tr>` spreading the attributes it receives.
   */
  RowComponent?: ComponentType<DataTableRowProps<T>>
  /**
   * Turns the table into a `role="grid"` with one roving tab stop: the row whose id is
   * `activeId` has `tabIndex` 0, the others -1, and focusing a row (or anything inside
   * it) calls `onActiveChange(id)`. When no rendered row is active the first row in view
   * is the tab stop, so the grid can always be entered. Row checkboxes leave the tab order.
   * A focused row draws an inset ring inside its cells. Arrow keys belong to the caller:
   * nothing is handled here. With `virtualize`, a row outside the window is not in the DOM:
   * after the caller sets the wrapper's `scrollTop`, the target row mounts on the
   * virtualizer's next render, so "scroll, then focus" has to wait for that row to appear.
   */
  rowFocus?: { activeId: string | null; onActiveChange: (id: string) => void }
  /**
   * Windowing for long lists. Needs `maxHeight` (the wrapper is the scroller). Once
   * `data.length` exceeds `threshold`, only the rows in view plus `overscan` (default 10)
   * are rendered, with a spacer row standing in for the rows above and one for the rows
   * below; a spacer of zero height is not rendered, so the rows sit between two spacers
   * only mid-list (the first window has no top spacer, the last no bottom one). Every
   * row is pinned to `rowHeight` px, so keep it equal to the row's real height. Selection still covers every row of `data`.
   */
  virtualize?: { threshold: number; rowHeight: number; overscan?: number }
  className?: string
  'data-testid'?: string
}

const DENSITY: Record<NonNullable<DataTableProps<unknown>['density']>, { row: string; head: string }> = {
  comfortable: { row: 'h-[60px]', head: 'h-10' },
  regular: { row: 'h-[52px]', head: 'h-10' },
  compact: { row: 'h-[42px]', head: 'h-9' },
}

const SKELETON_ROWS = 5
const SKELETON_WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-1/3']
const DEFAULT_OVERSCAN = 10

// A column id goes into a quoted attribute selector: escape the quote and the backslash, and
// write the newline characters (illegal inside a CSS string) as hex escapes.
const cssString = (s: string): string =>
  s
    .replace(/[\\"]/g, '\\$&')
    .replace(/\n/g, '\\a ')
    .replace(/\r/g, '\\d ')
    .replace(/\f/g, '\\c ')

// Focus ring of a focusable row (`rowFocus`): inset box-shadows on its cells, because the
// browser outline on a <tr> is clipped by the overflow wrapper. Top and bottom on every
// cell, the inline-start edge on the first, the inline-end edge on the last. box-shadow has
// no logical sides, so the opposite edge is the `rtl:` twin. Whole class strings, so
// Tailwind can see them.
const ROW_RING = {
  mid: 'group-focus-visible/row:shadow-[inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]',
  first:
    'group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)] rtl:group-focus-visible/row:shadow-[inset_-2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]',
  last: 'group-focus-visible/row:shadow-[inset_-2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)] rtl:group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]',
  only: 'group-focus-visible/row:shadow-[inset_2px_0_0_0_var(--ring),inset_-2px_0_0_0_var(--ring),inset_0_2px_0_0_var(--ring),inset_0_-2px_0_0_var(--ring)]',
} as const

function rowRing(edge: { first: boolean; last: boolean }): string {
  if (edge.first) return edge.last ? ROW_RING.only : ROW_RING.first
  return edge.last ? ROW_RING.last : ROW_RING.mid
}

type CellMeta = ColumnMeta<unknown, unknown> | undefined

// Classes shared by a column's header and body cells: the 8px gutter with 16px
// edges, alignment, and the breakpoint it hides below.
function cellClass(meta: CellMeta, edge: { first: boolean; last: boolean }): string {
  return cn(
    'px-2',
    edge.first && 'ps-4',
    edge.last && 'pe-4',
    meta?.align === 'end' && 'text-end',
    meta?.hideBelow === 'shell' && 'hidden shell:table-cell',
    meta?.hideBelow === 'wide' && 'hidden wide:table-cell',
  )
}

export function DataTable<T>({
  columns,
  data,
  'aria-label': ariaLabel,
  caption,
  getRowId,
  density = 'comfortable',
  minWidth,
  maxHeight,
  selection,
  sorting: sortingProp,
  onSortingChange,
  manualSorting,
  isLoading,
  error,
  emptyState,
  toolbar,
  onRowClick,
  rowClassName,
  getRowTestId,
  footer,
  frame = 'card',
  RowComponent,
  rowFocus,
  virtualize,
  className,
  'data-testid': testId = 'data-table',
}: DataTableProps<T>) {
  const { t } = useTranslation('common')
  const wrapperRef = useRef<HTMLDivElement>(null)
  // Names this table's width container; the CSS identifier allows only these characters.
  const containerName = `dt-${useId().replace(/[^a-zA-Z0-9]/g, '')}`

  // Rows are keyed by index when there is no getRowId, which selects the wrong row
  // after a sort or a data refresh. Say so once, in development.
  const selectionOn = !!selection
  const hasRowId = !!getRowId
  const warnedNoRowId = useRef(false)
  useEffect(() => {
    if (import.meta.env.DEV && selectionOn && !hasRowId && !warnedNoRowId.current) {
      warnedNoRowId.current = true
      console.warn(
        '[DataTable] `selection` is set without `getRowId`: selection keys on the row index and will follow the wrong row after sorting or when data changes. Pass `getRowId`.',
      )
    }
  }, [selectionOn, hasRowId])

  // Sorting is the table's own unless the caller passes `sorting`.
  const [ownSorting, setOwnSorting] = useState<SortingState>([])
  const sorting = sortingProp ?? ownSorting
  const handleSortingChange: OnChangeFn<SortingState> = (updater) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater
    if (sortingProp === undefined) setOwnSorting(next)
    onSortingChange?.(next)
  }

  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: { sorting },
    onSortingChange: handleSortingChange,
    manualSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const { row: rowHeight, head: headHeight } = DENSITY[density]
  const sticky = maxHeight !== undefined

  // Every row of the table, in display order. Selection works on this list, not on
  // whichever rows happen to be painted, so it never narrows to a visual subset.
  const rows = table.getRowModel().rows
  const showSkeleton = !!isLoading
  const showError = !showSkeleton && !!error
  const showEmpty = !showSkeleton && !showError && rows.length === 0
  const showRows = !showSkeleton && !showError && rows.length > 0
  const leafColumns = table.getVisibleLeafColumns()
  const colCount = leafColumns.length + (selection ? 1 : 0)

  // Windowing needs the wrapper to be the scroller, which it only is with maxHeight.
  const virtualConfig = sticky ? virtualize : undefined
  const virtualOn = !!virtualConfig && showRows && rows.length > virtualConfig.threshold
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => wrapperRef.current,
    estimateSize: () => virtualConfig?.rowHeight ?? 0,
    overscan: virtualConfig?.overscan ?? DEFAULT_OVERSCAN,
    enabled: virtualOn,
  })
  // The rows to paint, and the display index of the first one. The spacers stand in for
  // the rows above and below the window (zero rows, all spacer, until the scroller is measured;
  // a spacer of zero height is left out).
  let paintedRows = rows
  let firstIndex = 0
  let padTop = 0
  let padBottom = 0
  if (virtualOn) {
    const items = virtualizer.getVirtualItems()
    const first = items[0]
    const last = items[items.length - 1]
    firstIndex = first ? first.index : 0
    paintedRows = first && last ? rows.slice(first.index, last.index + 1) : []
    padTop = first ? first.start : 0
    padBottom = virtualizer.getTotalSize() - (last ? last.end : 0)
  }

  // The roving tab stop: the active row, or the first row in view when the active one is not
  // painted (none, deleted, or scrolled out of the window), so the grid stays reachable. With
  // windowing the painted rows start with overscan above the view; the first row in view is
  // the one at the virtualizer's range start.
  const firstInView = virtualOn && virtualizer.range ? rows[virtualizer.range.startIndex] : undefined
  const tabStopId = rowFocus
    ? paintedRows.some((r) => r.id === rowFocus.activeId)
      ? rowFocus.activeId
      : (firstInView ?? paintedRows[0])?.id
    : undefined
  const cellRole = rowFocus ? 'gridcell' : undefined
  const columnHeaderRole = rowFocus ? 'columnheader' : undefined

  // Columns that hide by the table's own width. The wrapper is the container; the rules
  // match the cells by `data-col`.
  const containerColumns = leafColumns.filter((c) => c.columnDef.meta?.hideBelowContainer !== undefined)
  const containerCss = containerColumns
    .map(
      (c) =>
        `@container ${containerName} (max-width: ${((c.columnDef.meta?.hideBelowContainer ?? 0) - 0.02).toFixed(2)}px) { [data-col="${cssString(c.id)}"] { display: none } }`,
    )
    .join('\n')
  const wrapperStyle: CSSProperties = {}
  if (sticky) wrapperStyle.maxHeight = maxHeight
  if (containerColumns.length > 0) wrapperStyle.containerName = containerName

  const selectedCount = selection ? rows.filter((r) => selection.selected.has(r.id)).length : 0
  const allSelected = showRows && selectedCount === rows.length
  const someSelected = showRows && selectedCount > 0 && !allSelected

  const toggleAll = (e: MouseEvent) => {
    if (!selection) return
    const next = new Set(selection.selected)
    for (const r of rows) {
      if (allSelected) next.delete(r.id)
      else next.add(r.id)
    }
    selection.onChange(next, { shiftKey: e.shiftKey })
  }

  const toggleRow = (e: MouseEvent, row: Row<T>) => {
    if (!selection) return
    const next = new Set(selection.selected)
    if (next.has(row.id)) next.delete(row.id)
    else next.add(row.id)
    selection.onChange(next, { id: row.id, shiftKey: e.shiftKey })
  }

  // The header cell. With `maxHeight` the cells stick to the top of the scroller;
  // a border on the <tr> would scroll away, so the divider is an inset shadow.
  const headCell = cn(
    'text-start text-xs font-medium text-muted-foreground',
    sticky && 'sticky top-0 z-[2] bg-table-head shadow-[inset_0_-1px_0_var(--border)]',
  )

  const renderRow = (row: Row<T>, index: number) => {
    const selected = !!selection?.selected.has(row.id)
    const cells = row.getVisibleCells()
    // Everything DataTable puts on a row, so a RowComponent gets exactly what a plain <tr> would.
    const rowProps: HTMLAttributes<HTMLTableRowElement> & { 'data-testid'?: string } = {
      'data-testid': getRowTestId?.(row.original),
      'aria-selected': selection ? selected : undefined,
      'aria-rowindex': virtualOn ? index + 2 : undefined,
      tabIndex: rowFocus ? (row.id === tabStopId ? 0 : -1) : undefined,
      onFocus: rowFocus ? () => rowFocus.onActiveChange(row.id) : undefined,
      onClick: onRowClick ? () => onRowClick(row.original) : undefined,
      className: cn(
        'relative border-b last:border-b-0 transition-colors',
        rowFocus && 'group/row focus-visible:outline-none',
        rowHeight,
        selected ? 'bg-selected' : 'hover:bg-muted/60',
        onRowClick && 'cursor-pointer',
        rowClassName?.(row.original),
      ),
      style: virtualConfig ? { height: virtualConfig.rowHeight } : undefined,
    }
    const content = (
      <>
        {selection && (
          <td
            role={cellRole}
            // 12 + the 24px control + 8 = 44: the 16px box keeps its place 16px in (QA #18).
            className={cn('w-11 ps-3 pe-2', rowFocus && rowRing({ first: true, last: cells.length === 0 }))}
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              hitArea
              className="relative z-[1]"
              checked={selected}
              tabIndex={rowFocus ? -1 : undefined}
              onClick={(e) => toggleRow(e, row)}
              aria-label={t('table.select_row', { name: isolate(selection.rowLabel(row.original)) })}
            />
          </td>
        )}
        {cells.map((cell, i) => {
          const meta = cell.column.columnDef.meta
          const edge = { first: i === 0 && !selection, last: i === cells.length - 1 }
          return (
            <td
              key={cell.id}
              role={cellRole}
              data-col={cell.column.id}
              className={cn(
                cellClass(meta, edge),
                meta?.align === 'end' && 'tabular-nums',
                rowFocus && rowRing(edge),
              )}
              style={meta?.width ? { width: meta.width } : undefined}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          )
        })}
      </>
    )
    return RowComponent ? (
      <RowComponent key={row.id} row={row.original} index={index} selected={selected} {...rowProps}>
        {content}
      </RowComponent>
    ) : (
      <tr key={row.id} {...rowProps}>
        {content}
      </tr>
    )
  }

  const renderSkeletonRow = (index: number) => {
    return (
      <tr key={`skeleton-${index}`} className={cn('border-b last:border-b-0', rowHeight)}>
        {selection && (
          <td role={cellRole} className="w-11 ps-4 pe-2">
            <Skeleton className="h-4 w-4 rounded-[4px]" />
          </td>
        )}
        {leafColumns.map((column, i) => {
          const meta = column.columnDef.meta
          return (
            <td
              key={column.id}
              role={cellRole}
              data-col={column.id}
              className={cellClass(meta, { first: i === 0 && !selection, last: i === leafColumns.length - 1 })}
              style={meta?.width ? { width: meta.width } : undefined}
            >
              <Skeleton
                className={cn(
                  'h-3.5',
                  SKELETON_WIDTHS[(index + i) % SKELETON_WIDTHS.length],
                  meta?.align === 'end' && 'ms-auto',
                )}
              />
            </td>
          )
        })}
      </tr>
    )
  }

  const renderMessage = (content: ReactNode) => (
    <tr>
      <td role={cellRole} colSpan={colCount} className="px-4 py-8 text-center text-muted-foreground">
        {content}
      </td>
    </tr>
  )

  // Stands in for the rows outside the window; `aria-hidden` keeps it out of the grid
  // and it is a real <tr><td> so the table keeps its semantics. A spacer with no height is
  // not rendered at all, so at the end of the list the last row is the tbody's last child
  // and drops its border-b (the footer's border-t draws the edge).
  const renderSpacer = (position: 'top' | 'bottom', height: number) => (
    <tr key={`spacer-${position}`} aria-hidden="true">
      <td colSpan={colCount} className="p-0" style={{ height }} />
    </tr>
  )

  return (
    <div
      data-testid={testId}
      className={cn('overflow-hidden', frame === 'card' && 'rounded-[14px] border bg-card shadow-sm', className)}
    >
      {containerCss && <style>{containerCss}</style>}
      {toolbar && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-card p-3">
          {toolbar}
        </div>
      )}
      <div
        ref={wrapperRef}
        className={cn(
          // `relative`: the scroller is the containing block of any absolutely positioned
          // descendant, such as the `sr-only` span of a `headerSrOnly` column. Without it that span
          // is placed against an ancestor outside the scroller and, in the last column of a table
          // wider than its card, sticks out past the page edge and scrolls the whole page sideways.
          'relative overflow-x-auto',
          sticky && 'overflow-y-auto',
          containerColumns.length > 0 && '[container-type:inline-size]',
        )}
        style={sticky || containerColumns.length > 0 ? wrapperStyle : undefined}
      >
        <table
          role={rowFocus ? 'grid' : undefined}
          aria-label={ariaLabel}
          aria-busy={showSkeleton || undefined}
          aria-rowcount={virtualOn ? data.length + 1 : undefined}
          className="w-full text-sm"
          style={minWidth ? { minWidth } : undefined}
        >
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr
                key={hg.id}
                aria-rowindex={virtualOn ? 1 : undefined}
                className={cn('bg-table-head', !sticky && 'border-b', headHeight)}
              >
                {selection && (
                  <th scope="col" role={columnHeaderRole} className={cn(headCell, 'w-11 ps-3 pe-2')}>
                    <Checkbox
                      hitArea
                      className="relative z-[1]"
                      checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                      disabled={!showRows}
                      onClick={toggleAll}
                      aria-label={t('table.select_all')}
                    />
                  </th>
                )}
                {hg.headers.map((h, i) => {
                  const meta = h.column.columnDef.meta
                  const sort = h.column.getIsSorted()
                  const label = flexRender(h.column.columnDef.header, h.getContext())
                  return (
                    <th
                      key={h.id}
                      scope="col"
                      role={columnHeaderRole}
                      data-col={h.column.id}
                      aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}
                      className={cn(
                        headCell,
                        cellClass(meta, { first: i === 0 && !selection, last: i === hg.headers.length - 1 }),
                      )}
                      style={meta?.width ? { width: meta.width } : undefined}
                    >
                      {h.isPlaceholder ? null : h.column.getCanSort() ? (
                        <button
                          type="button"
                          className={cn(
                            // min 24x24: a target a pointer can hit (QA #18), the text no taller than before.
                            'group inline-flex min-h-6 min-w-6 items-center gap-1 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none',
                            'hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
                            sort && 'text-foreground',
                          )}
                          onClick={h.column.getToggleSortingHandler()}
                        >
                          <span className={cn(meta?.headerSrOnly && 'sr-only')}>{label}</span>
                          {sort === 'asc' ? (
                            <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          ) : sort === 'desc' ? (
                            <ArrowDown className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ArrowUpDown
                              className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      ) : meta?.headerSrOnly ? (
                        <span className="sr-only">{label}</span>
                      ) : (
                        label
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {showSkeleton
              ? Array.from({ length: SKELETON_ROWS }, (_, i) => renderSkeletonRow(i))
              : showError
                ? renderMessage(error)
                : showEmpty
                  ? renderMessage(emptyState ?? t('table.no_results'))
                  : virtualOn
                    ? [
                        padTop > 0 && renderSpacer('top', padTop),
                        ...paintedRows.map((row, i) => renderRow(row, firstIndex + i)),
                        padBottom > 0 && renderSpacer('bottom', padBottom),
                      ]
                    : paintedRows.map((row, i) => renderRow(row, i))}
          </tbody>
        </table>
      </div>
      {footer && <div className="border-t px-4 py-3">{footer}</div>}
    </div>
  )
}
