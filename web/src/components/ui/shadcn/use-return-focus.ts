import { useRef, type FocusEvent } from 'react'

type AutoFocusHandler = (event: Event) => void

interface ReturnFocusHandlers<E extends HTMLElement> {
  onOpenAutoFocus?: AutoFocusHandler
  onCloseAutoFocus?: AutoFocusHandler
  onFocusCapture?: (event: FocusEvent<E>) => void
}

/**
 * Focus return for the Radix Dialog family (Dialog, AlertDialog, Sheet).
 *
 * Radix only puts focus back on a `Trigger`, and these dialogs are almost
 * always controlled (opened from state, a menu item, a keyboard shortcut) with
 * no Trigger, so focus would fall to `<body>` on close. This hook remembers
 * what had focus when the dialog opened (the opener) and focuses it again on
 * close. Spread the result onto the Radix `Content`:
 *
 *   const focus = useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus })
 *   <Content {...focus} />
 *
 * Rules:
 * - the caller's handlers still run, first; a caller who calls
 *   `event.preventDefault()` in `onCloseAutoFocus` takes over focus entirely
 *   and nothing is refocused (Radix's documented contract);
 * - the opener is skipped when it is `<body>` or has left the document (a menu
 *   item that closed with its menu) - then nothing is refocused, as before;
 * - with a Trigger, Radix focuses the trigger right after this runs; that is
 *   the same element, so focus lands on it once.
 *
 * Radix dispatches `onOpenAutoFocus` only when focus is not already inside the
 * dialog, so a child with `autoFocus` (focused during commit) suppresses it. For
 * that case the hook also listens to `onFocusCapture`: the first focus that
 * arrives from outside the dialog carries the opener as its `relatedTarget`.
 */
export function useReturnFocus<E extends HTMLElement = HTMLElement>({
  onOpenAutoFocus,
  onCloseAutoFocus,
  onFocusCapture,
}: ReturnFocusHandlers<E> = {}) {
  // undefined: not recorded since the last close; null: recorded, there is none.
  const openerRef = useRef<HTMLElement | null | undefined>(undefined)

  return {
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement
      openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
      onOpenAutoFocus?.(event)
    },
    // A child with `autoFocus` takes focus during commit, so Radix never
    // dispatches onOpenAutoFocus; the first focus to arrive from outside the
    // dialog names the opener (its relatedTarget) instead.
    onFocusCapture: (event: FocusEvent<E>) => {
      onFocusCapture?.(event)
      if (openerRef.current !== undefined) return
      const from = event.relatedTarget
      openerRef.current =
        from instanceof HTMLElement && from !== document.body && !event.currentTarget.contains(from) ? from : null
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event)
      const opener = openerRef.current
      openerRef.current = undefined
      if (!event.defaultPrevented && opener?.isConnected) opener.focus({ preventScroll: true })
    },
  }
}
