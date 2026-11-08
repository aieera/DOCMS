import { useCallback } from 'react'
import { useBlocker } from '@tanstack/react-router'

// What a section can have open over the page, all portaled out of its panel: a dialog (Dialog,
// AlertDialog, ConfirmDialog, Popover), a Select's list, a menu.
const OPEN_OVERLAY = ['dialog', 'alertdialog', 'listbox', 'menu']
  .map((role) => `[role="${role}"][data-state="open"]`)
  .join(',')

type Where = { pathname: string }

/**
 * Visited sections stay mounted under `hidden`, so an overlay one of them opened would outlive a
 * change of section: open over another section's card, editing a draft nobody can see, and dropping
 * focus to <body> when it closes. While one is open, a change of section is refused, silently, as the
 * codes step refuses a navigation (seat B I-1). The overlay blocks the page, so only the browser's
 * Back and Forward get here; leaving /settings is the leave guard's business.
 */
export function useOverlaySectionGuard() {
  const shouldBlockFn = useCallback(
    ({ current, next }: { current: Where; next: Where }) =>
      next.pathname === current.pathname && document.querySelector(OPEN_OVERLAY) !== null,
    [],
  )
  useBlocker({ shouldBlockFn, enableBeforeUnload: false })
}
