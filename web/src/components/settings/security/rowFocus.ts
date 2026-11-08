import { useCallback, useEffect, useMemo, useRef } from 'react'

import { focusIsLost } from '@/lib/focusIsLost'

type Target = () => HTMLElement | null | undefined

/**
 * Where focus goes when a row of a Security list leaves: the same control on the next row, else on
 * the one before, else `fallback` (the list, or the card's heading). Never `<body>`.
 *
 * A row usually leaves after a ConfirmDialog closed. The dialog's close and the server's answer come
 * in either order, so the dialog hands focus back itself (`dialogClosed`): to where the row's focus
 * was sent if the row has already gone, else to its opener.
 */
export function useRowFocus(fallback: Target) {
  const controls = useRef(new Map<string, HTMLElement>())
  // A move that waits for a dialog to close: focus was inside it when the row left.
  const planned = useRef<{ key: string; target: HTMLElement | null | undefined } | null>(null)
  const fallbackRef = useRef(fallback)
  useEffect(() => {
    fallbackRef.current = fallback
  })

  return useMemo(() => {
    /** Focus goes to `target` now if `holder` has it or nothing has; else when the dialog for `key` closes. */
    const moveFrom = (key: string, holder: HTMLElement | null | undefined, target: HTMLElement | null | undefined) => {
      if (document.activeElement === holder || focusIsLost()) {
        planned.current = null
        target?.focus()
      } else {
        planned.current = { key, target }
      }
    }
    return {
      /** The ref callback for the control of row `id`. */
      bind: (id: string) => (el: HTMLElement | null) => {
        if (el) controls.current.set(id, el)
        else controls.current.delete(id)
      },
      control: (id: string) => controls.current.get(id) ?? null,
      moveFrom,
      /** Call while row `id` is still on screen; `ids` are the rows that have this control, in order. */
      leaving: (ids: readonly string[], id: string) => {
        const at = ids.indexOf(id)
        const neighbour = at < 0 ? undefined : ids[at + 1] ?? ids[at - 1]
        const next = (neighbour !== undefined && controls.current.get(neighbour)) || fallbackRef.current()
        moveFrom(id, controls.current.get(id), next)
      },
      /** For a ConfirmDialog's `onCloseAutoFocus`: the dialog about `key`, opened from `opener`. */
      dialogClosed: (event: Event, key: string | null, opener: HTMLElement | null | undefined) => {
        event.preventDefault()
        const waiting = planned.current
        planned.current = null
        // The row left while the dialog was closing, and focus has already gone on.
        if (!focusIsLost()) return
        if (waiting && waiting.key === key && waiting.target?.isConnected) {
          waiting.target.focus()
          return
        }
        if (opener?.isConnected) opener.focus()
        else fallbackRef.current()?.focus()
      },
    }
  }, [])
}

/**
 * Retry replaces a failed read with its content, and the Retry button goes with it: focus then lands
 * on `target`, once the content is on screen.
 */
export function useRetryFocus(ready: boolean, target: Target) {
  const retried = useRef(false)
  const targetRef = useRef(target)
  useEffect(() => {
    targetRef.current = target
  })
  useEffect(() => {
    if (!ready || !retried.current) return
    retried.current = false
    if (focusIsLost()) targetRef.current()?.focus()
  }, [ready])
  return useCallback(() => {
    retried.current = true
  }, [])
}
