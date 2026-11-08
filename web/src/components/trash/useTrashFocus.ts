// Where keyboard focus rests on the Trash page, for both views.
//
// Three moments lose it:
//
//  1. A row's own button removes the row it sits on (Restore): the button stays focused
//     while its call runs (aria-disabled, never `disabled`), and when the refetched list
//     drops the row, focus goes to the next row's checkbox, else the previous one's, else
//     the page fallback below. Only if focus was really lost: a user who has gone on to
//     another control keeps it.
//  2. A selection ends (Clear, or a bulk action whose rows left): the bar's buttons are
//     gone, so focus goes to the page fallback.
//  3. A confirm removes the control that opened its dialog (a row's Delete forever,
//     Remove from my trash, the bar's buttons): the dialog has nowhere to give focus
//     back to, so focus would end on <body> and a keyboard user would start again from
//     the top of the page. It goes to the opener if it survived (a refused purge, Empty
//     trash with items left), otherwise to the page fallback.
//
// The page fallback is one chain, used by all three: the table's select-all checkbox
// while rows remain, else the filter field, else the Empty trash button (while it is
// usable), else the page heading (the true-empty state replaces the table and the
// toolbar, so the heading is all that is left).
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** The id of the filter field in the toolbar (both views). */
export const TRASH_SEARCH_ID = 'trash-search'

/** A row hand-off older than this is stale: the row never left the way it expected (a slow refetch still fits). */
export const ROW_HAND_OFF_MS = 15_000

// How long a finished action waits for its row to leave before it is taken to have failed
// (the row stays, so there is nothing to hand on).
const SETTLE_GRACE_MS = 600

const CHECKBOX = '[role="checkbox"]'

export interface TrashFocus {
  /** Put on the element that wraps the table; its select-all checkbox is found inside it. */
  tableRef: RefObject<HTMLDivElement>
  focusSelectAll(): void
  /** Call when a dialog is requested, while the control that asked still has focus. */
  rememberOpener(): void
  /** Call when the dialog's confirm is pressed: the close that follows re-homes focus. */
  confirmed(): void
  /** For the dialog's `onCloseAutoFocus`. A close that was not confirmed (Cancel, Escape) is left alone. */
  onCloseAutoFocus(event: Event): void
  /**
   * Call when a row's own button starts an action that removes the row (Restore), while
   * the button still has focus: notes the row and its neighbours so focus can go on to one
   * of them when the row leaves.
   */
  rowActionStarted(): void
  /** Call when that action has finished, whatever its outcome. */
  rowActionFinished(): void
}

interface RowHandOff {
  /** The row as it was; the hand-off completes once it has left the document. */
  row: HTMLElement
  /** The rows to try, nearest first: after it, then before it. */
  around: HTMLElement[]
  at: number
  /** The action has finished; if the row is still here after the grace, it failed. */
  finishedAt?: number
}

const focusIsLost = () => {
  const el = document.activeElement
  return !el || el === document.body || el === document.documentElement || !el.isConnected
}

export function useTrashFocus({
  selectedCount,
  rowCount,
  emptyTrashId,
}: {
  selectedCount: number
  /** The rows the table shows now. */
  rowCount: number
  /** The id of the header's Empty trash button (the admin view). */
  emptyTrashId?: string
}): TrashFocus {
  const tableRef = useRef<HTMLDivElement>(null)

  // The newest props are read when focus moves (a frame after a close, or right after a
  // commit), so it is the refetched list that decides, not the one the action began on.
  // A layout effect, declared first: the effects below run after it, in order, in the same commit.
  const latest = useRef({ rowCount, emptyTrashId })
  useLayoutEffect(() => {
    latest.current = { rowCount, emptyTrashId }
  })

  const focusSelectAll = useCallback(() => {
    tableRef.current?.querySelector<HTMLElement>(`thead ${CHECKBOX}`)?.focus()
  }, [])

  // The page fallback: where focus goes when the control that had it is gone and nothing
  // nearer is left to take it.
  const rehome = useCallback(() => {
    const { rowCount: rows, emptyTrashId: emptyId } = latest.current
    const selectAll = tableRef.current?.querySelector<HTMLElement>(`thead ${CHECKBOX}`)
    const search = document.getElementById(TRASH_SEARCH_ID)
    const empty = emptyId ? (document.getElementById(emptyId) as HTMLButtonElement | null) : null
    const target =
      (rows > 0 ? selectAll : null) ?? search ?? (empty && !isDisabled(empty) ? empty : null) ?? pageHeading()
    target?.focus({ preventScroll: true })
  }, [])

  // 2. The selection ended with focus lost to the page.
  const hadSelection = useRef(false)
  useEffect(() => {
    if (selectedCount > 0) {
      hadSelection.current = true
      return
    }
    if (!hadSelection.current) return
    hadSelection.current = false
    if (focusIsLost()) rehome()
  }, [selectedCount, rehome])

  // 1. A row action removed the row that had focus.
  const handOff = useRef<RowHandOff | null>(null)

  const rowActionStarted = useCallback(() => {
    handOff.current = null
    const active = document.activeElement
    const row = active instanceof HTMLElement ? active.closest<HTMLElement>('tbody > tr') : null
    if (!row || !tableRef.current?.contains(row) || !row.parentElement) return
    const rows = Array.from(row.parentElement.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.querySelector(CHECKBOX) !== null,
    )
    const at = rows.indexOf(row)
    if (at < 0) return
    handOff.current = {
      row,
      around: [...rows.slice(at + 1), ...rows.slice(0, at).reverse()],
      at: Date.now(),
    }
  }, [])

  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Whether the hand-off is over: the row left (focus goes on if it was lost), or it never
  // will (the action failed, or the hand-off is stale).
  const settleRow = useCallback(() => {
    const pending = handOff.current
    if (!pending) return
    const now = Date.now()
    if (pending.row.isConnected) {
      const failed = pending.finishedAt !== undefined && now - pending.finishedAt >= SETTLE_GRACE_MS
      if (failed || now - pending.at > ROW_HAND_OFF_MS) handOff.current = null
      return
    }
    handOff.current = null
    if (!focusIsLost()) return
    const neighbour = pending.around.find((el) => el.isConnected)
    const box = neighbour?.querySelector<HTMLElement>(CHECKBOX)
    if (box) box.focus({ preventScroll: true })
    else rehome()
  }, [rehome])

  const rowActionFinished = useCallback(() => {
    if (!handOff.current) return
    handOff.current.finishedAt = Date.now()
    clearTimeout(settleTimer.current)
    settleTimer.current = setTimeout(settleRow, SETTLE_GRACE_MS)
  }, [settleRow])
  useEffect(() => () => clearTimeout(settleTimer.current), [])

  // After every render of the page (a cheap early return unless a hand-off is waiting), so
  // it sees the commit that removed the row however that came about.
  useLayoutEffect(() => {
    if (handOff.current) settleRow()
  })

  // 3. A confirm closed.
  const opener = useRef<HTMLElement | null>(null)
  const rememberOpener = useCallback(() => {
    const active = document.activeElement
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null
  }, [])

  const wasConfirmed = useRef(false)
  const confirmed = useCallback(() => {
    wasConfirmed.current = true
  }, [])

  const onCloseAutoFocus = useCallback(
    (event: Event) => {
      if (!wasConfirmed.current) return
      wasConfirmed.current = false
      event.preventDefault()
      const from = opener.current
      opener.current = null
      requestAnimationFrame(() => {
        if (from && from.isConnected && !isDisabled(from)) {
          from.focus({ preventScroll: true })
          return
        }
        rehome()
      })
    },
    [rehome],
  )

  return {
    tableRef,
    focusSelectAll,
    rememberOpener,
    confirmed,
    onCloseAutoFocus,
    rowActionStarted,
    rowActionFinished,
  }
}

// A control that cannot take focus now: natively disabled. (An aria-disabled control can,
// which is the point of it, so it does not count.)
function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true
}

// The last resort when the list emptied and no control is left: the page heading, which
// is made focusable for the purpose (the usual place to land after a route-level change).
function pageHeading(): HTMLElement | null {
  const heading = document.querySelector<HTMLElement>('main h1, h1')
  if (heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
  return heading
}
