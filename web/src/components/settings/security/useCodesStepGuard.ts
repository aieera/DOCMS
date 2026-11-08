import { useCallback, useEffect } from 'react'
import { useBlocker } from '@tanstack/react-router'

import { useAuthStore } from '@/store/authStore'

let holds = 0

/** Whether a dialog is holding the page. `SettingsLeaveGuard` stands aside: its Leave could not leave. */
export const codesStepHeld = () => holds > 0

/**
 * Holds the page while recovery codes exist only in a dialog, or are about to. The server has already
 * acted (two-step is on, the old codes are dead), so an unmounted dialog would lose the only copy. X,
 * Escape and an outside press stop at the dialog's `onOpenChange`; this is for what doesn't pass
 * through it: Back off /settings, a link, a reload, a closed tab.
 *
 * A navigation is refused without a prompt, since there is no choice to offer: Finish is on screen, and
 * leaving costs the codes. Nothing holds once the session is gone, for the reason in `SettingsLeaveGuard`.
 */
export function useCodesStepGuard(active: boolean) {
  const armed = useCallback(() => useAuthStore.getState().isAuthenticated, [])
  useBlocker({ shouldBlockFn: armed, enableBeforeUnload: armed, disabled: !active })

  useEffect(() => {
    if (!active) return undefined
    holds += 1
    return () => {
      holds -= 1
    }
  }, [active])
}
