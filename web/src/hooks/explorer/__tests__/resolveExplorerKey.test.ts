import { describe, expect, it } from 'vitest'

import { resolveExplorerKey, type KeyContext, type KeyInput } from '../useExplorerKeyboard'

// The key table of the explorer (spec §8), without a DOM.

const k = (key: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
})

const L: KeyContext = { view: 'list', columns: 1, dir: 'ltr', count: 30, activeIndex: 5, activeKind: 'file' }
const G: KeyContext = { ...L, view: 'grid', columns: 4 }
const RTL: KeyContext = { ...G, dir: 'rtl' }

describe('resolveExplorerKey', () => {
  describe('arrows', () => {
    it('step one row in Details and one row of tiles in Tiles, and the modifier picks the mode', () => {
      expect(resolveExplorerKey(k('ArrowDown'), L)).toEqual({ type: 'move', to: 6, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowUp'), L)).toEqual({ type: 'move', to: 4, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowDown', { shiftKey: true }), L)).toEqual({ type: 'move', to: 6, mode: 'extend' })
      expect(resolveExplorerKey(k('ArrowUp', { ctrlKey: true }), L)).toEqual({ type: 'move', to: 4, mode: 'focus' })
      expect(resolveExplorerKey(k('ArrowUp', { metaKey: true }), L)).toEqual({ type: 'move', to: 4, mode: 'focus' })
      expect(resolveExplorerKey(k('ArrowDown'), G)).toEqual({ type: 'move', to: 9, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowUp'), G)).toEqual({ type: 'move', to: 1, mode: 'select' })
    })

    it('Shift wins over Ctrl and Meta: the range is extended', () => {
      expect(resolveExplorerKey(k('ArrowDown', { shiftKey: true, ctrlKey: true }), L)).toEqual({ type: 'move', to: 6, mode: 'extend' })
    })

    it('Left and Right move in Tiles only, and swap under rtl', () => {
      expect(resolveExplorerKey(k('ArrowRight'), L)).toBeNull()
      expect(resolveExplorerKey(k('ArrowLeft'), L)).toBeNull()
      expect(resolveExplorerKey(k('ArrowRight'), G)).toEqual({ type: 'move', to: 6, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowLeft'), G)).toEqual({ type: 'move', to: 4, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowRight'), RTL)).toEqual({ type: 'move', to: 4, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowLeft'), RTL)).toEqual({ type: 'move', to: 6, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowLeft', { shiftKey: true }), RTL)).toEqual({ type: 'move', to: 6, mode: 'extend' })
    })

    it('Up and Down do not mirror under rtl', () => {
      expect(resolveExplorerKey(k('ArrowDown'), RTL)).toEqual({ type: 'move', to: 9, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowUp'), RTL)).toEqual({ type: 'move', to: 1, mode: 'select' })
    })

    it('a column count that is not a whole positive number counts as one column', () => {
      expect(resolveExplorerKey(k('ArrowDown'), { ...G, columns: 0 })).toEqual({ type: 'move', to: 6, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowDown'), { ...G, columns: Number.NaN })).toEqual({ type: 'move', to: 6, mode: 'select' })
    })
  })

  describe('Home, End, PageUp and PageDown', () => {
    it('go to the ends, and by ten rows in Details or three rows of tiles in Tiles', () => {
      expect(resolveExplorerKey(k('Home'), L)).toEqual({ type: 'move', to: 0, mode: 'select' })
      expect(resolveExplorerKey(k('End'), L)).toEqual({ type: 'move', to: 29, mode: 'select' })
      expect(resolveExplorerKey(k('End', { shiftKey: true }), L)).toEqual({ type: 'move', to: 29, mode: 'extend' })
      expect(resolveExplorerKey(k('Home', { ctrlKey: true }), L)).toEqual({ type: 'move', to: 0, mode: 'focus' })
      expect(resolveExplorerKey(k('PageDown'), L)).toEqual({ type: 'move', to: 15, mode: 'select' })
      expect(resolveExplorerKey(k('PageUp'), L)).toEqual({ type: 'move', to: 0, mode: 'select' })
      expect(resolveExplorerKey(k('PageDown'), G)).toEqual({ type: 'move', to: 17, mode: 'select' })
      expect(resolveExplorerKey(k('PageUp'), { ...G, activeIndex: 20 })).toEqual({ type: 'move', to: 8, mode: 'select' })
    })
  })

  describe('edges', () => {
    it('clamps a target to the list', () => {
      expect(resolveExplorerKey(k('ArrowDown'), { ...L, activeIndex: 29 })).toEqual({ type: 'move', to: 29, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowUp'), { ...L, activeIndex: 0 })).toEqual({ type: 'move', to: 0, mode: 'select' })
      expect(resolveExplorerKey(k('PageDown'), { ...L, activeIndex: 25 })).toEqual({ type: 'move', to: 29, mode: 'select' })
      expect(resolveExplorerKey(k('ArrowDown'), { ...G, activeIndex: 28 })).toEqual({ type: 'move', to: 29, mode: 'select' })
    })

    it('with no active item every step lands on the first item', () => {
      const none = { activeIndex: -1, activeKind: null } as const
      for (const key of ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']) {
        expect(resolveExplorerKey(k(key), { ...L, ...none })).toEqual({ type: 'move', to: 0, mode: 'select' })
        expect(resolveExplorerKey(k(key), { ...G, ...none })).toEqual({ type: 'move', to: 0, mode: 'select' })
      }
      expect(resolveExplorerKey(k('ArrowRight'), { ...G, ...none })).toEqual({ type: 'move', to: 0, mode: 'select' })
      expect(resolveExplorerKey(k('End'), { ...L, ...none })).toEqual({ type: 'move', to: 29, mode: 'select' })
    })

    it('does not move in an empty list', () => {
      const empty = { count: 0, activeIndex: -1, activeKind: null } as const
      for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']) {
        expect(resolveExplorerKey(k(key), { ...L, ...empty })).toBeNull()
      }
      expect(resolveExplorerKey(k('ArrowRight'), { ...G, ...empty })).toBeNull()
    })
  })

  describe('Space', () => {
    it('is Quick look on a file, nothing on a folder, and with Ctrl or Meta a toggle', () => {
      expect(resolveExplorerKey(k(' '), L)).toEqual({ type: 'quickLook' })
      expect(resolveExplorerKey(k(' '), { ...L, activeKind: 'folder' })).toEqual({ type: 'noop' })
      expect(resolveExplorerKey(k(' ', { ctrlKey: true }), L)).toEqual({ type: 'toggle' })
      expect(resolveExplorerKey(k(' ', { metaKey: true }), { ...L, activeKind: 'folder' })).toEqual({ type: 'toggle' })
    })

    it('has nothing to act on without an active item', () => {
      const none = { activeIndex: -1, activeKind: null } as const
      expect(resolveExplorerKey(k(' '), { ...L, ...none })).toBeNull()
      expect(resolveExplorerKey(k(' ', { ctrlKey: true }), { ...L, ...none })).toBeNull()
    })
  })

  describe('commands', () => {
    it('Enter opens the active item, Alt+Enter goes to the pane', () => {
      expect(resolveExplorerKey(k('Enter'), L)).toEqual({ type: 'open' })
      expect(resolveExplorerKey(k('Enter'), { ...L, activeKind: 'folder' })).toEqual({ type: 'open' })
      expect(resolveExplorerKey(k('Enter', { altKey: true }), L)).toEqual({ type: 'pane' })
      expect(resolveExplorerKey(k('Enter'), { ...L, activeIndex: -1, activeKind: null })).toBeNull()
    })

    it('Alt+Up and a bare Backspace go up; Alt+Up wins over the arrows', () => {
      expect(resolveExplorerKey(k('ArrowUp', { altKey: true }), L)).toEqual({ type: 'up' })
      expect(resolveExplorerKey(k('ArrowUp', { altKey: true }), G)).toEqual({ type: 'up' })
      expect(resolveExplorerKey(k('Backspace'), L)).toEqual({ type: 'up' })
      expect(resolveExplorerKey(k('Backspace', { shiftKey: true }), L)).toBeNull()
      expect(resolveExplorerKey(k('Backspace', { ctrlKey: true }), L)).toBeNull()
      expect(resolveExplorerKey(k('Backspace', { metaKey: true }), L)).toBeNull()
    })

    it('Ctrl or Meta + A selects all, by the letter in either case or by the physical key', () => {
      expect(resolveExplorerKey(k('a', { metaKey: true }), L)).toEqual({ type: 'selectAll' })
      expect(resolveExplorerKey(k('a', { ctrlKey: true }), L)).toEqual({ type: 'selectAll' })
      expect(resolveExplorerKey(k('A', { ctrlKey: true }), L)).toEqual({ type: 'selectAll' })
      // An Arabic layout: the key is the letter on that layout, the code is where it sits.
      expect(resolveExplorerKey(k('ش', { ctrlKey: true, code: 'KeyA' }), L)).toEqual({ type: 'selectAll' })
      expect(resolveExplorerKey(k('a'), L)).toBeNull()
      expect(resolveExplorerKey(k('a', { ctrlKey: true, shiftKey: true }), L)).toBeNull()
      expect(resolveExplorerKey(k('b', { ctrlKey: true }), L)).toBeNull()
    })

    it('Delete, F2 and Escape', () => {
      expect(resolveExplorerKey(k('Delete'), L)).toEqual({ type: 'delete' })
      expect(resolveExplorerKey(k('F2'), L)).toEqual({ type: 'rename' })
      expect(resolveExplorerKey(k('Escape'), L)).toEqual({ type: 'clear' })
    })

    it('Shift+F10 and the menu key open the context menu', () => {
      expect(resolveExplorerKey(k('F10', { shiftKey: true }), L)).toEqual({ type: 'contextMenu' })
      expect(resolveExplorerKey(k('ContextMenu'), L)).toEqual({ type: 'contextMenu' })
      expect(resolveExplorerKey(k('F10'), L)).toBeNull()
    })
  })

  describe('bare keys', () => {
    const MODS: [string, Partial<KeyInput>][] = [
      ['Ctrl', { ctrlKey: true }],
      ['Meta', { metaKey: true }],
      ['Shift', { shiftKey: true }],
    ]

    it.each(['Enter', 'Delete', 'F2', 'Escape', 'ContextMenu', 'Backspace'])('%s with Ctrl, ⌘ or Shift held is the browser\'s', (key) => {
      for (const [, mods] of MODS) expect(resolveExplorerKey(k(key, mods), L), `${key} ${JSON.stringify(mods)}`).toBeNull()
      expect(resolveExplorerKey(k(key, { ctrlKey: true, shiftKey: true }), L)).toBeNull()
    })

    it('and bare they are the explorer\'s', () => {
      expect(resolveExplorerKey(k('Enter'), L)).toEqual({ type: 'open' })
      expect(resolveExplorerKey(k('Delete'), L)).toEqual({ type: 'delete' })
      expect(resolveExplorerKey(k('F2'), L)).toEqual({ type: 'rename' })
      expect(resolveExplorerKey(k('Escape'), L)).toEqual({ type: 'clear' })
      expect(resolveExplorerKey(k('ContextMenu'), L)).toEqual({ type: 'contextMenu' })
      expect(resolveExplorerKey(k('Backspace'), L)).toEqual({ type: 'up' })
    })

    it('Shift+F10 still opens the context menu; with Ctrl or Meta too it does not', () => {
      expect(resolveExplorerKey(k('F10', { shiftKey: true }), L)).toEqual({ type: 'contextMenu' })
      expect(resolveExplorerKey(k('F10', { shiftKey: true, ctrlKey: true }), L)).toBeNull()
      expect(resolveExplorerKey(k('F10', { shiftKey: true, metaKey: true }), L)).toBeNull()
    })

    it('Alt+Enter stays the details pane, with Shift too', () => {
      expect(resolveExplorerKey(k('Enter', { altKey: true }), L)).toEqual({ type: 'pane' })
      expect(resolveExplorerKey(k('Enter', { altKey: true, shiftKey: true }), L)).toEqual({ type: 'pane' })
    })
  })

  describe('what stays with the browser', () => {
    it('Alt keys other than Up and Enter: Back (Alt+Left), Forward (Alt+Right), Alt+Home', () => {
      for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'Home', 'End', 'PageDown', 'Delete', 'F2', 'Backspace', ' ']) {
        expect(resolveExplorerKey(k(key, { altKey: true }), G)).toBeNull()
      }
    })

    it('keys the explorer has no use for', () => {
      for (const key of ['Tab', 'x', 'F5', 'Shift', 'Control', 'Insert']) expect(resolveExplorerKey(k(key), L)).toBeNull()
      expect(resolveExplorerKey(k('c', { ctrlKey: true }), L)).toBeNull()
    })
  })
})
