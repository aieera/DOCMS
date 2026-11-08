import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, type KeyboardEvent } from 'react'

import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { useDirection } from '@/hooks/useDirection'

// The explorer's keyboard model (spec §8) for the Details and Tiles lists. `resolveExplorerKey` is
// the pure table: which key means what, given the view, the active item and the direction.
// `useExplorerKeyboard` is the handler that guards a key event, resolves it and runs the command
// through the explorer's context. The page wires `onKeyDown` onto the list region.

/** The parts of a keyboard event the table reads. `code` is the physical key: Ctrl/⌘+A must work on a non-Latin layout. */
export type KeyInput = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; code?: string }

export type KeyContext = {
  view: 'list' | 'grid'
  /** Items per row in Tiles; ignored in Details. */
  columns: number
  /** The app's direction: Left and Right swap in Tiles under `rtl`. */
  dir: 'ltr' | 'rtl'
  /** The items the keys walk (the ones drawn). */
  count: number
  /** The active item's index, `-1` when there is none. */
  activeIndex: number
  activeKind: 'file' | 'folder' | null
}

export type KeyCommand =
  | {
      type: 'move'
      to: number
      /** `select`: the target becomes the selection; `extend`: the range from the anchor; `focus`: only the focus moves. */
      mode: 'select' | 'extend' | 'focus'
    }
  | { type: 'quickLook' | 'toggle' | 'open' | 'pane' | 'up' | 'selectAll' | 'delete' | 'rename' | 'clear' | 'contextMenu' | 'noop' }

/** PageUp and PageDown in Details move by this many rows; in Tiles by three rows of tiles. */
const PAGE_ROWS = 10
const PAGE_TILE_ROWS = 3

const clamp = (n: number, count: number) => Math.min(count - 1, Math.max(0, n))

/**
 * What a key means (spec §8). `null`: the explorer has no use for it, and the browser keeps it.
 * `noop`: the explorer takes the key and does nothing with it (Space on a folder must not scroll the page).
 * Movement is `null` while the list is empty; from no active item it lands on the first (Home and
 * End excepted); a target is clamped to the list. Alt belongs to the browser (Alt+Left and Alt+Right
 * are Back and Forward) except Alt+Up (Up one folder) and Alt+Enter (the details pane). Enter, Backspace,
 * Delete, F2, Escape and the menu key are bare keys: with Ctrl, ⌘ or Shift held they are the browser's
 * (Shift+F10, the menu key's chord, excepted).
 */
export function resolveExplorerKey(e: KeyInput, c: KeyContext): KeyCommand | null {
  const mod = e.ctrlKey || e.metaKey
  const { key } = e

  if (e.altKey) {
    if (key === 'ArrowUp') return { type: 'up' }
    if (key === 'Enter') return { type: 'pane' }
    return null
  }

  const plain = !mod && !e.shiftKey
  const mode = e.shiftKey ? 'extend' : mod ? 'focus' : 'select'
  const grid = c.view === 'grid'
  const columns = Math.max(1, Math.floor(c.columns) || 1)
  /** A move by `delta` items, or to `to` when it is absolute. */
  const toIndex = (to: number): KeyCommand | null => (c.count === 0 ? null : { type: 'move', to: clamp(to, c.count), mode })
  const by = (delta: number): KeyCommand | null => toIndex(c.activeIndex < 0 ? 0 : c.activeIndex + delta)

  switch (key) {
    case 'ArrowDown':
      return by(grid ? columns : 1)
    case 'ArrowUp':
      return by(grid ? -columns : -1)
    case 'ArrowRight':
    case 'ArrowLeft': {
      if (!grid) return null
      // "Next" follows the reading direction: Right in an LTR app, Left in an RTL one.
      const next = (key === 'ArrowRight') === (c.dir === 'ltr')
      return by(next ? 1 : -1)
    }
    case 'Home':
      return toIndex(0)
    case 'End':
      return toIndex(c.count - 1)
    case 'PageDown':
      return by(grid ? PAGE_TILE_ROWS * columns : PAGE_ROWS)
    case 'PageUp':
      return by(grid ? -PAGE_TILE_ROWS * columns : -PAGE_ROWS)
    case ' ':
      if (c.activeIndex < 0) return null
      if (mod) return { type: 'toggle' }
      return c.activeKind === 'file' ? { type: 'quickLook' } : { type: 'noop' }
    // The keys below are the explorer's only bare: with Ctrl, ⌘ or Shift held they belong to the browser
    // or the OS (Ctrl+Enter, Shift+Delete, Ctrl+Escape...). Shift+F10 is the one chord, and means the menu key.
    case 'Enter':
      return plain && c.activeIndex >= 0 ? { type: 'open' } : null
    case 'Backspace':
      return plain ? { type: 'up' } : null
    case 'Delete':
      return plain ? { type: 'delete' } : null
    case 'F2':
      return plain ? { type: 'rename' } : null
    case 'Escape':
      return plain ? { type: 'clear' } : null
    case 'F10':
      return e.shiftKey && !mod ? { type: 'contextMenu' } : null
    case 'ContextMenu':
      return plain ? { type: 'contextMenu' } : null
    default:
      // Select all: by the letter, or by the physical key on a layout whose letter is not Latin.
      if (mod && !e.shiftKey && (key.toLowerCase() === 'a' || e.code === 'KeyA')) return { type: 'selectAll' }
      return null
  }
}

/** Fields that take their own keys. `contenteditable="false"` is not one. */
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
/** Menus and dialogs opened from an item are portalled, but React still bubbles their keys to the list's handler. */
const OVERLAYS = '[role="menu"], [role="dialog"], [role="alertdialog"]'
/** The first thing the details pane has to offer the keyboard. */
export const PANE_FOCUSABLE = 'button:not([disabled]), a[href], textarea:not([disabled]), [tabindex="0"]'

/** A `[data-explorer-key="…"]` selector for `key`. */
const bySelector = (key: string) => `[data-explorer-key="${key.replace(/["\\]/g, '\\$&')}"]`

/**
 * The keyboard of the Details and Tiles lists: `onKeyDown` goes on the list region.
 *
 * It acts only on a key pressed on an item (`[data-explorer-key]`) of this list, or on the list
 * itself (the region, its grid or its listbox). A key from anywhere else (a sort button, the Select
 * all box, a row's checkbox, Load more, a field, a menu or dialog opened from a row and portalled
 * out of the list) is left alone and not prevented. It walks `visibleItems` from the selection's
 * active item.
 *
 * - Moves select (`selectOnly`), extend (`extendTo`, with Shift) or only focus (`setActive`, with
 *   Ctrl/⌘), then `focusItem` brings the target into view and gives it focus.
 * - Space is Quick look on a file (nothing on a folder), and with Ctrl/⌘ toggles the active item.
 * - Enter opens (a folder takes focus to its first item), Alt+Enter moves focus to the details pane,
 *   Backspace and Alt+Up go up a folder (focus lands on the folder just left).
 * - Delete and F2 run the delete and rename commands on the selection; Ctrl/⌘+A selects all;
 *   Escape clears the selection; Shift+F10 and the menu key open the active item's context menu.
 * - A key that repeats does only what a move does: a held Enter, Backspace or Delete is one press.
 *
 * `columns` is the Tiles column count (`view.columns`); the mirroring reads the app's direction.
 */
export function useExplorerKeyboard(opts: { columns: number }): { onKeyDown: (e: KeyboardEvent) => void } {
  const ctx = useExplorer()
  const dir = useDirection()
  const { columns } = opts

  // The handler never changes identity: it reads the latest render's values when a key arrives.
  const live = useRef({ ctx, dir, columns })
  useInsertionEffect(() => {
    live.current = { ctx, dir, columns }
  })

  // Alt+Enter: the frame that waits for the pane to be there, gone with the list.
  const frame = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
    },
    [],
  )

  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const list = e.currentTarget as HTMLElement
    const target = e.target
    if (e.defaultPrevented) return
    // A key that belongs to an input method (composing text, or the browser's `Process` placeholder) is not a command.
    if (e.nativeEvent?.isComposing || e.key === 'Process') return
    if (!(target instanceof Element) || !list.contains(target)) return
    if (target.closest(EDITABLE)) return
    const overlay = target.closest(OVERLAYS)
    if (overlay && list.contains(overlay)) return
    // An item of this list, or the list itself: not what is inside an item or beside the items.
    const onItem = target.matches('[data-explorer-key]')
    if (!onItem && target !== list && !target.matches('[role="grid"], [role="listbox"]')) return

    const { ctx, dir, columns } = live.current
    const { visibleItems: items, selection, history, actions, view } = ctx
    const activeKey = selection.activeKey
    const activeIndex = activeKey === null ? -1 : items.findIndex((item) => item.key === activeKey)
    const active = activeIndex < 0 ? undefined : items[activeIndex]

    const cmd = resolveExplorerKey(e, {
      view: view.mode === 'grid' ? 'grid' : 'list',
      columns,
      dir,
      count: items.length,
      activeIndex,
      activeKind: active?.kind ?? null,
    })
    if (!cmd) return
    e.preventDefault()
    if (e.repeat && cmd.type !== 'move') return

    switch (cmd.type) {
      case 'move': {
        const to = items[cmd.to]
        if (!to) return
        if (cmd.mode === 'select') selection.selectOnly(to.key)
        else if (cmd.mode === 'extend') selection.extendTo(to.key)
        else selection.setActive(to.key)
        ctx.focusItem(to.key)
        return
      }
      case 'quickLook':
        if (active?.kind === 'file') ctx.quickLook(active.id)
        return
      case 'toggle':
        if (activeKey !== null) selection.toggle(activeKey)
        return
      case 'open':
        if (active) ctx.openItem(active, { focusFirst: true })
        return
      case 'pane':
        view.setPaneOpen(true)
        if (frame.current !== null) cancelAnimationFrame(frame.current)
        // The pane may only be mounted by now: focus its first control a frame later.
        frame.current = requestAnimationFrame(() => {
          frame.current = null
          live.current.ctx.paneRef.current?.querySelector<HTMLElement>(PANE_FOCUSABLE)?.focus()
        })
        return
      case 'up':
        // Through the provider, not `history.up()`: the row that had focus goes with the folder, so
        // focus follows the folder just left into its parent instead of falling to the page.
        if (history.canUp) ctx.goUp()
        return
      case 'selectAll':
        selection.selectAll()
        return
      case 'delete':
        actions.run('delete')
        return
      case 'rename':
        actions.run('rename')
        return
      case 'clear':
        selection.clear()
        return
      case 'contextMenu': {
        // The focused item, else the active one: the menu opens beside its start edge, where the name is.
        const el = onItem ? target : activeKey === null ? null : list.querySelector(bySelector(activeKey))
        if (!el) return
        const rect = el.getBoundingClientRect()
        el.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: dir === 'rtl' ? rect.right - 24 : rect.left + 24,
            clientY: rect.top + rect.height / 2,
          }),
        )
        return
      }
      case 'noop':
        return
    }
  }, [])

  return useMemo(() => ({ onKeyDown }), [onKeyDown])
}
