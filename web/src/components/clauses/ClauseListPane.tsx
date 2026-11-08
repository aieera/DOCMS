import { useEffect, useMemo, useRef, type Ref } from 'react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { ResultSummary } from '@/components/ui/ResultSummary'
import { SearchInput } from '@/components/ui/SearchInput'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { statusCounts } from './clauseFilters'
import { ClauseFilterSelects } from './ClauseFilterSelects'
import { ClauseList, type ClauseListHandle } from './ClauseList'
import { LIST_PANE_MIN } from './clausePanes'
import type { ClausesSearch } from './clauseSearch'
import type { ClauseStatus } from './clauseStatus'
import type { ClauseLibrary } from './useClauseLibrary'

type Segment = 'all' | ClauseStatus

/** Scrolls `scroller`, and only it, so `row` shows at its top. A row already in view stays where it is. */
function scrollRowIntoList(scroller: HTMLElement, row: Element) {
  const pane = scroller.getBoundingClientRect()
  const box = row.getBoundingClientRect()
  if (box.top < pane.top || box.bottom > pane.bottom) scroller.scrollTop += box.top - pane.top
}

interface ClauseListPaneProps {
  lib: ClauseLibrary
  /** The rows that pass the search and every filter. */
  items: Clause[]
  q: string
  onQueryChange: (q: string) => void
  /** The search field's id: the page moves focus there. */
  searchId: string
  filters: Pick<ClausesSearch, 'jurisdiction' | 'tag' | 'category' | 'status'>
  /** A change to the filters; a key set to undefined clears that filter. */
  onFilterChange: (patch: Partial<ClausesSearch>) => void
  onClearFilters: () => void
  selectedId?: string
  onSelect: (id: string) => void
  onCreate: () => void
  listRef: Ref<ClauseListHandle>
}

/** The middle pane: search, status and result count over the clause rows, which scroll on their own. */
export function ClauseListPane({
  lib,
  items,
  q,
  onQueryChange,
  searchId,
  filters,
  onFilterChange,
  onClearFilters,
  selectedId,
  onSelect,
  onCreate,
  listRef,
}: ClauseListPaneProps) {
  const { t } = useTranslation('common')
  const { jurisdiction, tag, category, status } = filters
  const counts = useMemo(
    () => statusCounts(lib.inScope, { jurisdiction, tag, category }),
    [lib.inScope, jurisdiction, tag, category],
  )
  const hasFilter = Boolean(q.trim() || jurisdiction || tag || category || status)
  // Pass it only when there is nothing to show: a failed refetch must not blank a list on screen.
  const failed = lib.isError && items.length === 0

  const scrollerRef = useRef<HTMLDivElement>(null)

  // A new answer starts at its first result, not partway down where the last one was.
  useEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0
  }, [q, jurisdiction, tag, category, status])

  // A link or a reload: the list opens on the selected row. Once, with the first settled rows: after
  // that a row is only ever selected where the reader already is.
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || lib.isSearching || items.length === 0) return
    placed.current = true
    const scroller = scrollerRef.current
    const row = selectedId && scroller?.querySelector(`[data-clause-id="${selectedId}"]`)
    if (scroller && row) scrollRowIntoList(scroller, row)
  }, [items, lib.isSearching, selectedId])

  const segment = (value: Segment, label: string, count: number) => ({
    value,
    label,
    // Figures nobody read: no count until the library has loaded.
    count: lib.isLoading || (lib.isError && lib.loaded.length === 0) ? undefined : count,
    testId: `clause-segment-${value}`,
  })

  const summary = () => {
    if (lib.isLoading || failed) return ''
    // `items` holds only the local matches until the server answers: no final figure yet.
    if (lib.isSearching) return t('clauses.searching')
    if (lib.matched === undefined) return t('clauses.result_count', { count: items.length })
    const shown = isolate(formatNumber(items.length))
    // Status narrows on the client, among the rows listed. How many of the rest would pass is not
    // known, so setting these against the service's total ("100 of 250") would claim what nobody knows.
    if (items.length < lib.clauses.length) {
      return t('clauses.result_count_listed', { shown, listed: isolate(formatNumber(lib.clauses.length)) })
    }
    return t('clauses.result_of_total', { count: lib.matched, shown })
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', LIST_PANE_MIN)}>
      <div className="flex shrink-0 flex-col gap-2.5 border-b px-4 py-3">
        <SearchInput
          id={searchId}
          label={t('clauses.search_label')}
          placeholder={t('clauses.search_placeholder')}
          value={q}
          onChange={onQueryChange}
          className="max-w-none flex-none"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<Segment>
            size="sm"
            aria-label={t('clauses.status_filter')}
            className="max-w-full"
            data-testid="clause-status"
            value={status ?? 'all'}
            onValueChange={(value) => onFilterChange({ status: value === 'all' ? undefined : value })}
            options={[
              segment('all', t('clauses.segment_all'), counts.all),
              segment('approved', t('clauses.segment_approved'), counts.approved),
              segment('draft', t('clauses.segment_draft'), counts.draft),
            ]}
          />
          <ResultSummary size="sm" placement="inline" filtered={hasFilter} onClearFilters={onClearFilters}>
            {summary()}
          </ResultSummary>
        </div>
        <ClauseFilterSelects
          className="min-[1241px]:hidden"
          clauses={lib.loaded}
          jurisdiction={jurisdiction}
          tag={tag}
          onChange={(next) => onFilterChange({ jurisdiction: next.jurisdiction, tag: next.tag })}
        />
      </div>

      {!lib.complete && (
        <p role="note" className="shrink-0 border-b px-4 py-2 text-xs text-muted-foreground">
          {t('clauses.list_capped')}
        </p>
      )}
      {/* Rows still on screen after a failed read: the list stays, and this says it may be short. */}
      {lib.isError && !failed && (
        <div
          role="status"
          data-testid="clause-list-stale"
          className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2 text-xs text-muted-foreground"
        >
          {t(lib.serverQuery ? 'clauses.search_error' : 'clauses.list_error')}
          <Button variant="outline" size="sm" onClick={lib.refetch}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      <div
        ref={scrollerRef}
        data-testid="clause-list-scroll"
        aria-busy={lib.isSearching || undefined}
        className={cn(
          'min-h-0 flex-1 overflow-y-auto transition-opacity duration-150 motion-reduce:transition-none max-[900px]:max-h-[520px]',
          lib.isSearching && 'opacity-60',
        )}
      >
        <ClauseList
          ref={listRef}
          items={items}
          selectedId={selectedId}
          onSelect={onSelect}
          // An empty list that is still provisional is not "No clauses match".
          isLoading={lib.isLoading || (lib.isSearching && items.length === 0)}
          isError={failed}
          onRetry={lib.refetch}
          emptyKind={lib.loaded.length === 0 ? 'library' : lib.exhaustive ? 'filtered' : 'capped'}
          onClearFilters={onClearFilters}
          onCreate={onCreate}
        />
      </div>
    </div>
  )
}
