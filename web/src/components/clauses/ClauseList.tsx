import { forwardRef, useCallback, useId, useImperativeHandle, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { Clause } from '@/api/clauses'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Skeleton } from '@/components/ui/Skeleton'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'
import { clauseStatusOf } from './clauseStatus'
import { ClauseStatusBadge } from './ClauseStatusBadge'

const SKELETON_ROWS = 6

const EMPTY_COPY = {
  library: { title: 'clauses.empty_title', description: 'clauses.empty' },
  filtered: { title: 'clauses.no_match_title', description: 'clauses.no_match_desc' },
  capped: { title: 'clauses.no_match_capped_title', description: 'clauses.no_match_capped_desc' },
} as const

/** What the page holds on to: Esc in the detail pane puts focus back on the row it came from. */
export type ClauseListHandle = {
  /** Focuses the tab stop: the selected row, else the first. Does nothing on an empty list. */
  focus(): void
  /** Focuses a row; false (and nothing moves) when no row has that id. */
  focusRow(id: string): boolean
}

interface ClauseListProps {
  items: Clause[]
  selectedId?: string
  onSelect: (id: string) => void
  isLoading: boolean
  /** Pass it only when there is nothing to show: it replaces the list with the error and Retry. */
  isError: boolean
  onRetry: () => void
  /**
   * Why `items` is empty: the library has no clauses at all, the filters hide them all, or nothing
   * matched in the part of a capped library that could be checked, so an older clause may still match.
   */
  emptyKind: 'library' | 'filtered' | 'capped'
  onClearFilters: () => void
  onCreate: () => void
}

const ROW =
  'relative flex flex-col gap-1.5 border-b border-border px-4 py-3.5 transition-colors duration-150 motion-reduce:transition-none'

// The title button is the row's one control; its ::after stretches over the whole row (the row is
// `relative`), so a press anywhere selects and the focus ring is the row's inset edge.
const ROW_BUTTON =
  'min-w-0 flex-1 truncate text-start text-sm font-semibold leading-5 text-foreground outline-none ' +
  'after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring'

/**
 * The clause rows, one tab stop (a roving tabindex): Tab lands on the selected row, else the first;
 * the arrow keys, Home and End move focus without selecting; Enter and Space select. Loading, error
 * and the two empty cases stand in for the list.
 */
export const ClauseList = forwardRef<ClauseListHandle, ClauseListProps>(function ClauseList(
  { items, selectedId, onSelect, isLoading, isError, onRetry, emptyKind, onClearFilters, onCreate },
  ref,
) {
  const { t } = useTranslation('common')
  const baseId = useId()
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  // The row focus last rested on inside the list; cleared when focus leaves, so the next Tab lands on the selection.
  const [focusedId, setFocusedId] = useState<string | null>(null)

  const has = (id: string | null | undefined): id is string => !!id && items.some((c) => c.id === id)
  const tabStop = has(focusedId) ? focusedId : has(selectedId) ? selectedId : items[0]?.id

  const focusRow = useCallback((id: string) => {
    const el = rowRefs.current.get(id)
    if (!el) return false
    el.focus()
    return true
  }, [])

  useImperativeHandle(ref, () => ({ focus: () => void (tabStop && focusRow(tabStop)), focusRow }), [focusRow, tabStop])

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const last = items.length - 1
    let to: number
    if (e.key === 'ArrowDown') to = Math.min(index + 1, last)
    else if (e.key === 'ArrowUp') to = Math.max(index - 1, 0)
    else if (e.key === 'Home') to = 0
    else if (e.key === 'End') to = last
    else return
    e.preventDefault()
    focusRow(items[to].id)
  }

  if (isLoading) {
    return (
      <ul aria-label={t('clauses.list_label')} aria-busy="true" data-testid="clause-list-loading" className="m-0 list-none p-0">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <li key={i} aria-hidden="true" data-testid="clause-row-skeleton" className={ROW}>
            <Skeleton className="h-5 w-3/5" />
            <Skeleton className="h-[18px] w-full" />
            <Skeleton className="h-[18px] w-4/5" />
            <Skeleton className="h-4 w-1/4" />
          </li>
        ))}
      </ul>
    )
  }

  if (isError) {
    return (
      <div data-testid="clause-list-error" className="p-4">
        <ErrorState size="sm" message={t('clauses.list_error')} onRetry={onRetry} />
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <EmptyState
        variant="plain"
        headingLevel={2}
        data-testid="clause-list-empty"
        title={t(EMPTY_COPY[emptyKind].title)}
        description={t(EMPTY_COPY[emptyKind].description)}
        action={
          emptyKind === 'library' ? (
            <Button onClick={onCreate}>{t('clauses.new')}</Button>
          ) : (
            <Button variant="outline" onClick={onClearFilters}>
              {t('filters.clear')}
            </Button>
          )
        }
      />
    )
  }

  return (
    <ul
      aria-label={t('clauses.list_label')}
      className="m-0 list-none p-0"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocusedId(null)
      }}
    >
      {items.map((c, index) => {
        const selected = c.id === selectedId
        const status = clauseStatusOf(c)
        const statusId = `${baseId}-${c.id}-status`
        const metaId = `${baseId}-${c.id}-meta`
        const meta = t('clauses.row_meta', {
          jurisdiction: isolate(c.jurisdiction || t('clauses.no_jurisdiction')),
          version: isolate(formatNumber(c.version)),
        })
        return (
          <li key={c.id} className={cn(ROW, selected ? 'bg-selected' : 'hover:bg-muted/60')}>
            <div className="flex items-start gap-2">
              <button
                ref={(el) => {
                  if (el) rowRefs.current.set(c.id, el)
                  else rowRefs.current.delete(c.id)
                }}
                type="button"
                data-clause-id={c.id}
                dir="auto"
                title={c.name}
                tabIndex={c.id === tabStop ? 0 : -1}
                aria-current={selected ? 'true' : undefined}
                aria-describedby={`${statusId} ${metaId}`}
                className={ROW_BUTTON}
                onClick={() => onSelect(c.id)}
                onFocus={() => setFocusedId(c.id)}
                onKeyDown={(e) => onKeyDown(e, index)}
              >
                {c.name}
              </button>
              <span id={statusId} className="shrink-0">
                <ClauseStatusBadge status={status} size="sm" />
              </span>
            </div>
            <p dir="auto" className="line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">
              {c.body_text}
            </p>
            <p
              id={metaId}
              data-testid="clause-row-meta"
              title={c.jurisdiction || undefined}
              className="truncate text-xs leading-4 text-muted-foreground"
            >
              {meta}
            </p>
          </li>
        )
      })}
    </ul>
  )
})
