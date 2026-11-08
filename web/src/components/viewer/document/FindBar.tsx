// The find band under the viewer's toolbar (spec 7.6): a field, "2 of 14", previous and next match,
// and Close. In the redaction flavour it also marks the matches. The bar owns the query and the
// position; the text it searches comes in as `source`, and where a match is shown is the caller's:
// `onNavigate` says which match is current, and `onResult` hands over everything the canvas needs.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  type Ref,
} from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SearchInput } from '@/components/ui/SearchInput'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'
import { isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { FIND_CAP, stepIndex, type FindMatch } from './findText'
import { useDocumentFind, type DocumentFind, type FindSource } from './useDocumentFind'

/** What the bar has found so far, for the canvas that shows it. */
export interface FindResult extends DocumentFind {
  /** The query as searched (trimmed). */
  query: string
  /**
   * The match the bar is on; `null` without matches. A new object each time the bar goes to a match,
   * even the one it is already on (Enter on the only match), and the same object otherwise: a view
   * that scrolls to it when this changes scrolls again exactly when the user asks to be taken back.
   * Pass it on as it is.
   */
  current: FindMatch | null
}

export interface FindBarProps {
  /**
   * The text to search; `null` while the viewer has none yet. Its `pages` must be referentially
   * stable (memoised, as `useFindSource` does): a new array every render makes a new result every
   * render, and `onResult` into the parent's state then loops.
   */
  source: FindSource | null
  flavour: 'find' | 'redact'
  /**
   * The page the viewer shows. A new query starts at the first match on or after it, as a reader
   * looking for the next one expects; without one it starts at the first match of the document.
   */
  page?: number
  /** The bar went to this match (the first one of a new query, or a step): show its page. */
  onNavigate(m: FindMatch): void
  onClose(): void
  /**
   * Redaction flavour: turn the matches into regions. At most the first 1000 (`FIND_CAP`): when the
   * bar says "1,000+" there are more, and the caller has to say so.
   */
  onMark?(matches: FindMatch[]): void
  /** Receives the field, for the caller to focus. */
  inputRef?: Ref<HTMLInputElement>
  /** Told whenever the matches, the query or the current match change, and with `null` when the bar goes away. */
  onResult?(result: FindResult | null): void
}

// The match the bar is on. `visit` counts the steps and is not read: it only makes the object new.
function currentMatch(page: number | undefined, start: number | undefined, end: number | undefined, _visit: number): FindMatch | null {
  return page === undefined || start === undefined || end === undefined ? null : { page, start, end }
}

// Where a new query starts: the first match on or after `page`. While the document is still being
// read and every match so far lies before it, the choice waits (`null`); once it has been read to the
// end the search wraps to the first match.
function startIndex(matches: readonly FindMatch[], page: number | undefined, indexing: boolean): number | null {
  if (matches.length === 0) return null
  if (page === undefined) return 0
  const at = matches.findIndex((m) => m.page >= page)
  if (at >= 0) return at
  return indexing ? null : 0
}

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) (ref as MutableRefObject<T | null>).current = value
}

export function FindBar({ source, flavour, page: viewerPage, onNavigate, onClose, onMark, inputRef, onResult }: FindBarProps) {
  const { t } = useTranslation('documents')
  const [query, setQuery] = useState('')
  // The match the bar is on; `null` until the query's first match is chosen (startIndex).
  const [index, setIndex] = useState<number | null>(null)
  // Bumped by a step, so that stepping onto the match the bar is already on still shows it.
  const [stepped, setStepped] = useState(0)
  const find = useDocumentFind(source, query)
  const { matches } = find
  const trimmed = query.trim()
  const startAt = startIndex(matches, viewerPage, find.indexing)
  // No matches, no position: they can vanish with the query unchanged (the source changed under it, a
  // copy or mode switch), and a kept `index` would read "1 of 0" with Previous and Next enabled.
  const chosen = matches.length === 0 ? null : (index ?? startAt)
  if (matches.length === 0 && index !== null) setIndex(null)
  // Kept: the reader paging on afterwards must not take the bar to another match.
  if (index === null && startAt !== null) setIndex(startAt)
  const position = chosen === null ? 0 : Math.min(chosen, Math.max(matches.length - 1, 0))
  const page = chosen === null ? undefined : matches[position]?.page
  const start = chosen === null ? undefined : matches[position]?.start
  const end = chosen === null ? undefined : matches[position]?.end
  const current = useMemo(() => currentMatch(page, start, end, stepped), [page, start, end, stepped])

  // Later callbacks are read at call time: a parent that passes a new function each render must not
  // send the bar to the match again.
  const onNavigateRef = useRef(onNavigate)
  const onCloseRef = useRef(onClose)
  const onResultRef = useRef(onResult)
  useEffect(() => {
    onNavigateRef.current = onNavigate
    onCloseRef.current = onClose
    onResultRef.current = onResult
  })

  useEffect(() => {
    if (page !== undefined && start !== undefined && end !== undefined) onNavigateRef.current({ page, start, end })
  }, [page, start, end, stepped])

  const result = useMemo<FindResult>(() => ({ ...find, query: trimmed, current }), [find, trimmed, current])
  useEffect(() => {
    onResultRef.current?.(result)
  }, [result])
  useEffect(() => () => onResultRef.current?.(null), [])

  const wrapRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    setRef(inputRef, wrapRef.current?.querySelector('input') ?? null)
    return () => setRef(inputRef, null)
  }, [inputRef])

  // Escape on the empty field closes the bar; with text, the field clears first (SearchInput does
  // that). Like SearchInput, this listens on `window` in the capture phase: a dialog around the viewer
  // (Quick look) listens on the document and would close with the bar otherwise.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      const input = wrapRef.current?.querySelector('input')
      if (!input || document.activeElement !== input || input.value !== '') return
      e.stopPropagation()
      e.preventDefault()
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])

  const step = (dir: 1 | -1) => {
    if (chosen === null) return
    setIndex(stepIndex(position, matches.length, dir))
    setStepped((n) => n + 1)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return
    e.preventDefault()
    step(e.shiftKey ? -1 : 1)
  }

  // "1,000+" when the list stops at the cap: the one figure for the status and the Mark button.
  const total = find.capped ? isolateCount(formatNumber(FIND_CAP), true) : formatNumber(matches.length)
  let status: ReactNode = null
  if (source?.kind === 'unavailable') {
    // Said at once, before anything is typed: there is nothing to wait for.
    status = t('viewer.find.unavailable')
  } else if (trimmed !== '') {
    if (chosen !== null) {
      status = t('viewer.find.position', { current: formatNumber(position + 1), total })
    } else if (matches.length > 0) {
      // Matches so far all lie before the page being read: the choice waits for the rest.
      status = t('viewer.find.indexing')
    } else {
      // No text yet (OCR still loading) is not "no matches".
      status = find.indexing || source === null ? t('viewer.find.indexing') : t('viewer.find.count', { count: 0 })
    }
  }

  return (
    <div data-testid="find-bar" className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background px-3">
      {/* The key handler sits on a wrapper, since the field takes no handler of its own. */}
      <div ref={wrapRef} className="contents" onKeyDown={onKeyDown}>
        <SearchInput
          label={t('viewer.find.label')}
          value={query}
          onChange={(v) => {
            setQuery(v)
            setIndex(null)
          }}
          debounceMs={200}
          autoFocus
        />
      </div>
      <span data-testid="find-status" aria-live="polite" className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
        {status}
        {find.indexing && matches.length > 0 && <Spinner className="h-3.5 w-3.5" />}
      </span>
      {/* Up and down are not mirrored: they are directions of the page, not of the text. */}
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('viewer.find.previous')} disabled={chosen === null} onClick={() => step(-1)}>
        <ChevronUp aria-hidden="true" />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('viewer.find.next')} disabled={chosen === null} onClick={() => step(1)}>
        <ChevronDown aria-hidden="true" />
      </Button>
      {flavour === 'redact' && (
        <Button type="button" variant="outline" size="sm" disabled={matches.length === 0} onClick={() => onMark?.(matches)}>
          {t('viewer.find.mark', { total })}
        </Button>
      )}
      {source?.kind === 'ocr' && source.navOnly && (
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={t('viewer.find.nav_only')}>
          {t('viewer.find.nav_only')}
        </span>
      )}
      <Button type="button" variant="ghost" size="icon-sm" className="ms-auto" aria-label={t('viewer.find.close')} onClick={onClose}>
        <X aria-hidden="true" />
      </Button>
    </div>
  )
}
