import type { RefObject } from 'react'

import { focusIsLost } from '@/lib/focusIsLost'

/**
 * `onCloseAutoFocus` for a dialog of the Security section: focus never ends on `<body>`. The dialog
 * hands focus back to its opener, which can be gone (its row went with two-step) or under `hidden`
 * (Back changed the section behind the dialog), where `focus()` does nothing. Then it lands on `near`,
 * and failing that on the heading of the section on screen.
 *
 * This runs just before the dialog hands focus back; the microtask, just after (`SettingsLeaveGuard`).
 */
export function keepFocusOnPage(near?: RefObject<HTMLElement>) {
  return () => {
    queueMicrotask(() => {
      if (focusIsLost()) near?.current?.focus()
      if (focusIsLost()) document.querySelector<HTMLElement>('[data-settings-panel]:not([hidden]) h2[tabindex="-1"]')?.focus()
    })
  }
}
