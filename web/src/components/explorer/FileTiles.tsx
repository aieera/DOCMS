import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { withoutKeys, type ExplorerItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FileTile } from '@/components/explorer/FileTile'
import { LoadMoreFooter } from '@/components/explorer/LoadMoreFooter'
import { useFocusAcrossWindowing } from '@/components/explorer/useFocusAcrossWindowing'
import { Skeleton } from '@/components/ui/Skeleton'
import { useLoadMoreSentinel } from '@/hooks/explorer/useLoadMoreSentinel'

// The Tiles view (spec §3.2): a listbox of tiles in a grid that wraps at the width it is given.

/** A tile's least width, the gap between tiles, and the padding around the grid. */
const TILE_MIN = 148
const GAP = 12
const PAD = 16
/** A tile is 136px high; with the gap under it a row is 148px. */
const ROW_STRIDE = 148
/** Past this many items only the rows near the view are in the DOM. */
const VIRTUALIZE_ABOVE = 200
const OVERSCAN = 3
/** The next page starts loading when the last tile in view is within this many items of the end. */
const LOAD_AHEAD = 20
const SKELETONS = 8

/** How many tiles fit across `width`: what `repeat(auto-fill, minmax(148px, 1fr))` makes of the box inside the padding. */
const columnsFor = (width: number) => Math.max(1, Math.floor((width - 2 * PAD + GAP) / (TILE_MIN + GAP)))

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] content-start gap-3 p-4'

/**
 * `items` as the page draws them (the provider's `visibleItems`; an item a move is hiding is left
 * out here too). One tab stop: the active tile. Up to 200 items every tile is in the DOM and the
 * browser wraps the grid; above that the rows are windowed (`useVirtualizer` over rows of
 * `columns` tiles), and the next page loads from the window's own range.
 *
 * The listbox holds the options and nothing else (axe: required children). So the load-more
 * sentinel and the footer sit AFTER it inside the box that scrolls, and the loading skeletons are
 * drawn beside an empty listbox that says it is busy (`loading` asks for that state while the page's
 * own `isLoading` is off: the card has no rows and has not yet decided what an empty list says). The columns the width allows are reported to
 * the provider (`view.setColumns`): the keyboard moves by them, and the windowed rows use them.
 */
export function FileTiles({ items, loading: undecided = false }: { items: ExplorerItem[]; loading?: boolean }) {
  const { t } = useTranslation('common')
  const { data, selection, view, actions, registerScroller } = useExplorer()
  const { columns, setColumns } = view
  const { hasNextPage, isFetchingNextPage, error, fetchNextPage } = data
  const scrollRef = useRef<HTMLDivElement>(null)

  const { movingKeys } = actions
  const shown = useMemo(() => withoutKeys(items, movingKeys), [items, movingKeys])
  const loading = data.isLoading || undecided

  // ── columns ──

  // Measured before the first paint (a windowed list lays out by them), then kept up to date.
  useLayoutEffect(() => {
    const box = scrollRef.current
    if (!box) return
    // A box with no width (hidden, or not laid out) has no columns to report.
    const report = (width: number) => {
      if (width > 0) setColumns(columnsFor(width))
    }
    report(box.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) report(entry.contentRect.width)
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [setColumns])

  // ── windowing ──

  const virtualOn = !loading && shown.length > VIRTUALIZE_ABOVE
  // The rule only says React Compiler would skip memoising this component (the virtualiser
  // returns functions it cannot memoise safely); nothing here relies on that memoisation.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: Math.ceil(shown.length / columns),
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_STRIDE,
    overscan: OVERSCAN,
    // The padding of the grid, and the last row's gap only up to the same 16px.
    paddingStart: PAD,
    paddingEnd: PAD - GAP,
    enabled: virtualOn,
  })
  const focusTracking = useFocusAcrossWindowing(virtualOn)
  const virtualRows = virtualOn ? virtualizer.getVirtualItems() : []
  const rowItems = (row: number) => shown.slice(row * columns, (row + 1) * columns)

  // Rows outside the window are not in the DOM: the page asks this to bring one in.
  useEffect(() => {
    if (!virtualOn) return
    registerScroller((index) => virtualizer.scrollToIndex(Math.floor(index / columns)))
    return () => registerScroller(null)
  }, [registerScroller, virtualOn, virtualizer, columns])

  // ── the roving tab stop ──

  // The active tile, or when it is not painted (none, gone, scrolled out of the window) the first
  // tile in view, so the list stays reachable by Tab.
  const painted = virtualOn ? virtualRows.flatMap((row) => rowItems(row.index)) : shown
  const firstInView = virtualOn && virtualizer.range ? shown[virtualizer.range.startIndex * columns] : undefined
  const tabStopKey = painted.some((item) => item.key === selection.activeKey) ? selection.activeKey : (firstInView ?? painted[0])?.key

  // ── loading more ──

  // Windowed: the last tile painted is within LOAD_AHEAD of the end. Never while a page is on its
  // way, and never after one failed (the footer's button is the retry).
  const lastRow = virtualRows[virtualRows.length - 1]
  const lastPainted = lastRow ? Math.min((lastRow.index + 1) * columns, shown.length) - 1 : -1
  const fetchRef = useRef(fetchNextPage)
  useEffect(() => {
    fetchRef.current = fetchNextPage
  })
  useEffect(() => {
    if (virtualOn && hasNextPage && !isFetchingNextPage && !error && lastPainted >= shown.length - LOAD_AHEAD) fetchRef.current()
  }, [virtualOn, hasNextPage, isFetchingNextPage, error, lastPainted, shown.length])

  // Not windowed: an element after the grid, watched against the box that scrolls.
  const sentinel = useLoadMoreSentinel({
    enabled: !virtualOn && hasNextPage && !isFetchingNextPage && !error,
    onLoad: fetchNextPage,
    marginPx: Math.ceil(LOAD_AHEAD / columns) * ROW_STRIDE,
  })

  const label = t('explorer.files')
  const tile = (item: ExplorerItem, index?: number) => (
    <FileTile
      key={item.key}
      item={item}
      active={item.key === tabStopKey}
      selected={selection.selected.has(item.key)}
      posInSet={index === undefined ? undefined : index + 1}
      // More pages unloaded: the total is not known.
      setSize={index === undefined ? undefined : hasNextPage ? -1 : shown.length}
    />
  )

  let list = null
  if (loading) {
    list = (
      <>
        <div role="listbox" aria-label={label} aria-multiselectable="true" aria-busy="true" />
        <div aria-hidden="true" className={GRID}>
          {Array.from({ length: SKELETONS }, (_, i) => (
            <Skeleton key={i} className="h-[136px] rounded-[10px]" />
          ))}
        </div>
      </>
    )
  } else if (shown.length > 0 && virtualOn) {
    list = (
      <div role="listbox" aria-label={label} aria-multiselectable="true" className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualRows.map((row) => (
          <div
            key={row.key}
            className="absolute start-4 end-4 top-0 grid content-start gap-3"
            style={{ transform: `translateY(${row.start}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {rowItems(row.index).map((item, i) => tile(item, row.index * columns + i))}
          </div>
        ))}
      </div>
    )
  } else if (shown.length > 0) {
    list = (
      <div role="listbox" aria-label={label} aria-multiselectable="true" className={GRID}>
        {shown.map((item) => tile(item))}
      </div>
    )
  }

  return (
    <div ref={scrollRef} data-testid="file-tiles" className="min-h-0 flex-1 overflow-y-auto" {...focusTracking}>
      {list}
      {!virtualOn && hasNextPage && <div ref={sentinel} aria-hidden="true" className="h-px" />}
      {hasNextPage && (
        <div className="px-4 pb-4">
          <LoadMoreFooter />
        </div>
      )}
    </div>
  )
}
