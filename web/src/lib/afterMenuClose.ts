/** How long to wait for the menu to hand focus back before opening anyway. */
export const MENU_CLOSE_FALLBACK_MS = 600

/**
 * Runs `open` once the menu whose item was just selected has finished closing.
 * Call it from a menu item's `onSelect` to open a dialog.
 *
 * Why: Radix hands focus back (to the menu's trigger, or for a context menu to the
 * element that had focus when it opened) only when the menu's exit animation ends. A
 * dialog that opens before that records the vanishing menu item as its opener, so
 * closing the dialog leaves focus on `<body>`; one that opens after it records the
 * element that got focus back and gives focus to it again.
 *
 * What it waits for depends on the menu:
 * - A dropdown names its trigger in `aria-labelledby` (the ARIA menu-button pattern):
 *   it waits for that trigger to take focus. A menu naming a trigger that no longer
 *   exists (e.g. it was removed) opens at once.
 * - A context menu has no trigger to name, so it names none: it waits for focus to
 *   land on anything outside the menu.
 * With no menu around the focused element, `open` runs at once. If focus never comes
 * back (a secondary-click on something that cannot hold focus), `open` runs after
 * `MENU_CLOSE_FALLBACK_MS`. It runs exactly once.
 */
export function afterMenuClose(open: () => void): void {
  const menu = document.activeElement?.closest('[role="menu"]')
  if (!menu) {
    open()
    return
  }
  const triggerId = menu.getAttribute('aria-labelledby')
  const trigger = triggerId ? document.getElementById(triggerId) : null
  if (triggerId && !trigger) {
    open()
    return
  }

  let timer = 0
  let settled = false
  let stopListening = () => {}
  const go = () => {
    if (settled) return
    settled = true
    stopListening()
    window.clearTimeout(timer)
    open()
  }

  if (trigger) {
    trigger.addEventListener('focus', go)
    stopListening = () => trigger.removeEventListener('focus', go)
  } else {
    const onFocusIn = (e: FocusEvent) => {
      if (!menu.contains(e.target as Node)) go()
    }
    document.addEventListener('focusin', onFocusIn)
    stopListening = () => document.removeEventListener('focusin', onFocusIn)
  }
  timer = window.setTimeout(go, MENU_CLOSE_FALLBACK_MS)
}
