import { useEffect, useLayoutEffect, useRef, type FocusEvent } from 'react'
import { AlertCircle, CheckCircle2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { cn } from '@/lib/cn'
import { focusIsLost } from '@/lib/focusIsLost'

export type UnsavedChangesState = 'hidden' | 'dirty' | 'saving' | 'saved'

export interface UnsavedChangesBarProps {
  state: UnsavedChangesState
  onSave: () => void
  onDiscard: () => void
  /**
   * Called by the Dismiss button, and 6 s after `saved` appears (the timer waits while keyboard
   * focus is inside the bar); the caller then passes `hidden`.
   */
  onDismiss: () => void
  /**
   * The failure of the last save, on its own row (`role="alert"`). It is hidden while a save runs,
   * so every failure inserts the row afresh and is spoken, even with the same text as the last.
   */
  error?: string | null
  /** Replaces "You have unsaved changes", for example with a count. */
  message?: string
  className?: string
}

/** How long the "saved" confirmation stays before `onDismiss` is called. */
export const SAVED_DISMISS_MS = 6000

/**
 * Text written into a live region one effect after the region mounts. A live region that arrives
 * with its text already in it is skipped by most screen readers; this one is announced when it
 * appears (the dirty message when the bar shows, hidden or saved to dirty; the saved status), and
 * not again on dirty to saving to dirty because it stays mounted. It is also the visible text, so
 * nothing is read twice. A new `text` is announced as it changes. The text is set on the DOM node
 * rather than through state: React renders the span with no children. Callers key each use, so
 * the dirty message and the saved status are never one reused instance.
 */
function SpokenText({ text, role, className }: { text: string; role?: 'status'; className: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.textContent = text
  }, [text])
  return <span ref={ref} role={role} aria-live={role ? undefined : 'polite'} className={className} />
}

// Whether focus is inside `root` and shows a keyboard ring (`:focus-visible`): a keyboard user is
// working in the bar. A mouse click on Save also hands focus to Dismiss, but that focus is not
// visible, and nobody is reading the bar by keyboard. A browser without `:focus-visible` counts as
// keyboard, so the bar errs on the side of staying.
function keyboardFocusIn(root: HTMLElement): boolean {
  const active = document.activeElement
  if (!active || !root.contains(active)) return false
  try {
    return active.matches(':focus-visible')
  } catch {
    return true
  }
}

// Moves focus to `el`, making it focusable for the moment if it is a plain container. The tabindex
// goes again on blur so the container does not join the page's tab order.
function parkFocus(el: HTMLElement | null) {
  if (!el?.isConnected) return
  if (!el.hasAttribute('tabindex')) {
    el.setAttribute('tabindex', '-1')
    el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true })
  }
  el.focus({ preventScroll: true })
}

/**
 * The bar that appears at the foot of a form while its draft differs from what is saved (SP6 spec
 * 5.2; SP7 imports it too). Presentation only: the caller owns the draft and the state.
 *
 * - `dirty` and `saving` are a region named "Unsaved changes"; `saved` holds a status.
 * - Focus never moves when the bar appears. It is looked after in three places, because a focused
 *   button that is disabled or removed drops focus to `<body>`:
 *   - Save was focused and a save starts: focus waits on the bar itself, and comes back to Save if
 *     the save fails.
 *   - Save was focused and the save succeeds: focus goes to Dismiss. If the bar then goes back to
 *     `dirty` with focus lost, focus goes to Save.
 *   - The bar hides with focus in it: focus goes to the bar's parent element (a last resort; a
 *     caller that knows a better place, such as the card heading after Discard, focuses it in its
 *     own handler first, and the bar then leaves focus alone).
 *   In every case focus is only moved when it was lost or is still inside the bar: if the user has
 *   moved on to a field, the bar does not take it back.
 * - The "saved" state hides itself after 6000 ms, but not while keyboard focus (`:focus-visible`)
 *   is inside the bar: the timer restarts, in full, when focus leaves. Focus from a mouse click
 *   and hover do not pause it.
 * - A caller that unmounts the bar instead of passing `hidden` handles focus itself.
 */
export function UnsavedChangesBar({
  state,
  onSave,
  onDiscard,
  onDismiss,
  error,
  message,
  className,
}: UnsavedChangesBarProps) {
  const { t } = useTranslation('common')
  const rootRef = useRef<HTMLDivElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const dismissRef = useRef<HTMLButtonElement>(null)
  const parentRef = useRef<HTMLElement | null>(null)
  const prevState = useRef<UnsavedChangesState>('hidden')
  // The control in the bar that last took focus. Browsers disagree on whether a button that is
  // disabled or removed while focused sends a blur, so blur is not tracked: the next state change
  // reads this, and acts only if focus was lost or is still inside the bar.
  const held = useRef<HTMLElement | null>(null)

  const onDismissRef = useRef(onDismiss)
  useEffect(() => {
    onDismissRef.current = onDismiss
  })

  // The auto-hide runs while the bar says "saved" unless keyboard focus is inside it: keyboard
  // focus entering stops it, and focus leaving starts a fresh 6000 ms. (Native listeners, not
  // state: nothing to go stale when a focused control is removed without a blur.)
  useEffect(() => {
    const root = rootRef.current
    if (state !== 'saved' || !root) return
    let id: number | undefined
    const stop = () => window.clearTimeout(id)
    const start = () => {
      stop()
      id = window.setTimeout(() => onDismissRef.current(), SAVED_DISMISS_MS)
    }
    const onIn = () => {
      if (keyboardFocusIn(root)) stop()
    }
    const onOut = (e: globalThis.FocusEvent) => {
      if (!root.contains(e.relatedTarget as Node | null)) start()
    }
    if (!keyboardFocusIn(root)) start()
    root.addEventListener('focusin', onIn)
    root.addEventListener('focusout', onOut)
    return () => {
      stop()
      root.removeEventListener('focusin', onIn)
      root.removeEventListener('focusout', onOut)
    }
  }, [state])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (root) parentRef.current = root.parentElement
    const prev = prevState.current
    prevState.current = state
    if (prev === state) return
    if (state === 'hidden') {
      const target = held.current
      held.current = null
      if (target && focusIsLost()) {
        parkFocus(parentRef.current)
      }
      return
    }
    const target = held.current
    if (!target) return
    const active = document.activeElement
    if (active && active !== document.body && !root?.contains(active)) {
      held.current = null // the user is somewhere else: leave them there
      return
    }
    if (state === 'saving') root?.focus({ preventScroll: true })
    else if (state === 'saved') dismissRef.current?.focus()
    else if (state === 'dirty') {
      // Back from a failed save (Save, or Discard, is enabled again) or from "saved" (Dismiss is
      // gone): the control that had focus if it is still there, else Save.
      ;(target.isConnected && target !== root ? target : saveRef.current)?.focus()
    }
  }, [state])

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) held.current = e.target as HTMLElement
    // A click on the bar's padding focuses the bar itself; remember that too, unless a control
    // is already held (the parked root during a save must not replace Save).
    else if (!held.current) held.current = e.currentTarget
  }

  if (state === 'hidden') return null
  const saved = state === 'saved'
  const saving = state === 'saving'

  return (
    <div
      ref={rootRef}
      data-unsaved-bar
      role={saved ? undefined : 'region'}
      aria-label={saved ? undefined : t('unsaved.region')}
      tabIndex={-1}
      onFocus={onFocus}
      className={cn(
        'sticky bottom-4 z-[5] max-[800px]:bottom-3',
        'flex flex-wrap items-center gap-3 rounded-[14px] border bg-card py-3 pe-3 ps-5 shadow-lg outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {saved ? (
        <>
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-chart-2" />
          <SpokenText
            key="saved"
            role="status"
            text={t('unsaved.saved')}
            className="flex-1 text-sm font-medium"
          />
          <Button
            ref={dismissRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="[&_svg]:size-3.5"
            aria-label={t('unsaved.dismiss')}
            onClick={onDismiss}
          >
            <X aria-hidden="true" />
          </Button>
        </>
      ) : (
        <>
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-chart-5" />
          <SpokenText
            key="message"
            text={message ?? t('unsaved.message')}
            className="min-w-40 flex-1 text-sm font-medium"
          />
          {/* One item, so that on a phone both buttons drop to a row of their own instead of
              Save wrapping alone. */}
          <div className="ms-auto flex items-center gap-3">
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onDiscard}>
              {t('unsaved.discard')}
            </Button>
            <Button
              ref={saveRef}
              type="button"
              size="sm"
              loading={saving}
              data-testid="unsaved-save"
              onClick={onSave}
            >
              {t('unsaved.save')}
            </Button>
          </div>
          {error && !saving ? (
            <div role="alert" className="basis-full text-xs leading-4 text-destructive">
              {error}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
