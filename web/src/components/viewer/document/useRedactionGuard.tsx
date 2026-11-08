// The redaction guard (PF-10): regions marked and not applied are never dropped without a word.
// Leaving Redaction mode with some asks "Discard {n} pending redactions?" first. Every mode change
// already goes through `requestMode` (the toolbar, "Open redaction", a citation jump, the Escape
// chain), so wrapping that one function is enough for the mode. Leaving the viewer asks the same
// question (final review C-I-2 / B-I3):
//   - a route change: the router's blocker. On the full page, a move to another path (Back, Close,
//     a link, another document); the viewer's own link writes keep the path. Quick look writes
//     nothing to the address bar, so there any move leaves it (Open as full page, browser Back);
//   - closing or reloading the browser tab: `beforeunload`;
//   - Quick look's own ways out (its Close, Escape, a click outside): `confirmLeave`.
// DocumentViewer (Task 14) owns the draft and composes:
//
//   const draft = useRedactionDraft(versionId)
//   const guard = useRedactionGuard(useMemo(() => makeRequestMode(state.set), [state.set]), mode, draft, { embedded })
//   // context: requestMode = guard.requestMode; render guard.dialog outside anything a mode flips
import { useBlocker } from '@tanstack/react-router'
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'

import type { RedactionDraft } from './useRedactionDraft'
import type { ViewerMode } from './viewerSearch'

export interface RedactionGuard {
  /** Stable for the life of the hook. */
  requestMode(next: ViewerMode): void
  /**
   * Leaving the viewer by `leave` (Quick look's Close, Escape, a click outside). With regions
   * pending it asks, calls `leave` on Discard and returns true; else it returns false and leaves
   * the leaving to the caller. Stable for the life of the hook.
   */
  confirmLeave(leave: () => void): boolean
  /** The confirm; mount it where a mode change does not unmount it. */
  dialog: ReactNode
}

type Where = { pathname: string }

/**
 * `base` is the unguarded `requestMode` (`makeRequestMode(state.set)`); `mode` the mode shown
 * (`resolveMode(state.mode, caps)`); `draft` the regions not applied yet; `embedded` whether the
 * viewer is Quick look's.
 */
export function useRedactionGuard(
  base: (next: ViewerMode) => void,
  mode: ViewerMode,
  draft: RedactionDraft,
  { embedded = false }: { embedded?: boolean } = {},
): RedactionGuard {
  const { t } = useTranslation('documents')
  // What was asked for and the count at that moment (the title keeps it while the dialog closes).
  const [asked, setAsked] = useState<{ go(): void; count: number; open: boolean } | null>(null)
  const close = () => setAsked((a) => (a ? { ...a, open: false } : a))
  const live = useRef({ base, mode, count: draft.regions.length, clear: draft.clear, embedded })
  useLayoutEffect(() => {
    live.current = { base, mode, count: draft.regions.length, clear: draft.clear, embedded }
  })
  const pending = useCallback(() => live.current.mode === 'redact' && live.current.count > 0, [])

  const requestMode = useCallback(
    (next: ViewerMode) => {
      const { base: go, count } = live.current
      if (pending() && next !== 'redact') {
        setAsked({ go: () => live.current.base(next), count, open: true })
        return
      }
      go(next)
    },
    [pending],
  )

  const confirmLeave = useCallback(
    (leave: () => void) => {
      if (!pending()) return false
      setAsked({ go: leave, count: live.current.count, open: true })
      return true
    },
    [pending],
  )

  // Both stable, so the router keeps one blocker for the life of the viewer.
  const shouldBlockFn = useCallback(
    ({ current, next }: { current: Where; next: Where }) =>
      pending() && (live.current.embedded || current.pathname !== next.pathname),
    [pending],
  )
  const blocker = useBlocker({ shouldBlockFn, enableBeforeUnload: pending, withResolver: true })
  const blocked = blocker.status === 'blocked'

  const discard = () => {
    // The draft empties on the next render; until then, what this Discard lets through (Quick
    // look's close is a route change) must not be asked about again.
    live.current.count = 0
    live.current.clear()
    if (blocker.status === 'blocked') {
      blocker.proceed()
      return
    }
    if (!asked?.open) return
    asked.go()
    close()
  }

  const dialog = (
    <ConfirmDialog
      open={blocked || (asked?.open ?? false)}
      onOpenChange={(open) => {
        if (open) return
        if (blocker.status === 'blocked') blocker.reset()
        else close()
      }}
      title={t('viewer.redaction.discard', { count: blocked ? draft.regions.length : (asked?.count ?? 0) })}
      description={t('viewer.redaction.discard_hint')}
      confirmLabel={t('viewer.redaction.discard_action')}
      destructive
      onConfirm={discard}
    />
  )

  return { requestMode, confirmLeave, dialog }
}
