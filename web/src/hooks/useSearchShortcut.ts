import { useEffect, useRef } from 'react'

// The search shortcuts, shared by the header search bar (components/search/
// SearchCombobox.tsx) and the bare-shell palette (components/ui/CommandPalette.tsx):
// Ctrl/Cmd+K from anywhere, inputs included, and `/` outside a field.

/** True when a keystroke at `target` belongs to a field the user is typing in. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true
  if ((target as HTMLElement).isContentEditable) return true
  return (
    target.closest(
      '[role="combobox"], [role="listbox"], [role="dialog"], [role="alertdialog"], [role="menu"], [contenteditable], .cm-editor',
    ) !== null
  )
}

/**
 * Ctrl/Cmd+K calls `onChord`; `/` calls `onSlash`. Both claim the key.
 *
 * `/` fires only when the user is not typing in a field, a menu, a dialog or an editor, so a `/`
 * in a clause path, a query or a menu's typeahead is left alone. On a non-Latin layout (Arabic) the
 * K key reports another letter, so the physical key stands in - but only then: on a Latin layout
 * that moves K elsewhere (Dvorak) it is not ours. The chord needs Alt up: AltGr is Ctrl+Alt on
 * Windows, and AltGr+K types a letter on some layouts (CZ, HU, HR). A held chord auto-repeats; it is
 * still claimed (so the browser's own Ctrl+K does not fire) but `onChord` runs once.
 *
 * The callbacks may change every render; the window listener is added once.
 */
export function useSearchShortcut(onChord: () => void, onSlash: () => void) {
  const handlers = useRef({ onChord, onSlash })
  useEffect(() => {
    handlers.current = { onChord, onSlash }
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isK = e.key.toLowerCase() === 'k' || (e.code === 'KeyK' && !/^[a-z]$/i.test(e.key))
      if ((e.metaKey || e.ctrlKey) && !e.altKey && isK) {
        e.preventDefault()
        if (!e.repeat) handlers.current.onChord()
        return
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault()
        handlers.current.onSlash()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
