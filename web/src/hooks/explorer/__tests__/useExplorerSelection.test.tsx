// The files explorer's selection: click, toggle, select only, range extend, the active item,
// select all, clear, and the reconciling with the items it is given (an item that goes, a page
// that arrives, a new folder).

import { act, render, renderHook } from '@testing-library/react'
import { StrictMode, useLayoutEffect, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import type { Document, Folder } from '@/types/api'

import { useExplorerSelection, type ExplorerSelection } from '../useExplorerSelection'

const folder = (id: string) => toFolderItem({ id, name: id, workspace_id: 'ws', path: `/${id}`, document_count: 0, created_at: '2026-01-01T00:00:00Z' } as Folder)
const file = (id: string) => toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws', created_at: '2026-01-01T00:00:00Z' } as Document)

// Two folders, then three files, as the list shows them: a b c d e.
const A = folder('a')
const B = folder('b')
const C = file('c')
const D = file('d')
const E = file('e')
const ITEMS: ExplorerItem[] = [A, B, C, D, E]

/** The ids of a set of keys (`doc:c` -> `c`), in the set's own order. */
const ids = (keys: Iterable<string>) => [...keys].map((k) => k.replace(/^(doc|folder):/, ''))
/** The key of an item by its id: a and b are folders, the rest files. */
const key = (id: string) => ITEMS.find((i) => i.id === id)!.key

type Props = { items: ExplorerItem[]; cwdKey: string | null }

function setup(initial: Partial<Props> = {}, wrapper?: ComponentType<{ children: React.ReactNode }>) {
  const renders: ExplorerSelection[] = []
  const hook = renderHook(
    ({ items, cwdKey }: Props) => {
      const selection = useExplorerSelection(items, cwdKey)
      renders.push(selection)
      return selection
    },
    { initialProps: { items: ITEMS, cwdKey: null, ...initial } as Props, wrapper },
  )
  const sel = () => hook.result.current
  const picked = () => ids(sel().selected)
  return { ...hook, sel, picked, renders }
}

/** The same keys in any order: for the tests that add to a selection, where the Set's own order is not the point. */
const sorted = (list: string[]) => [...list].sort()

/** Runs one or more actions in a single act. */
const act1 = (fn: () => void) => act(() => fn())

describe('useExplorerSelection', () => {
  it('starts empty', () => {
    const { sel } = setup()
    expect(sel().selected.size).toBe(0)
    expect(sel().anchor).toBeNull()
    expect(sel().activeKey).toBeNull()
    expect(sel().selectedItems).toEqual([])
  })

  describe('click', () => {
    it('plain selects the item alone; it becomes the anchor and the active item', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('b'), {}))
      expect(picked()).toEqual(['b'])
      expect(sel().anchor).toBe(key('b'))
      expect(sel().activeKey).toBe(key('b'))
      act1(() => sel().click(key('d'), {}))
      expect(picked()).toEqual(['d'])
    })

    it('Shift extends from the anchor, Ctrl toggles, and a Shift range replaces the selection from the anchor', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      expect(picked()).toEqual(['a', 'b', 'c'])

      act1(() => sel().click(key('b'), { ctrlKey: true }))
      expect(picked()).toEqual(['a', 'c'])
      // The toggled item is the anchor and the active item, even though it was switched off.
      expect(sel().anchor).toBe(key('b'))
      expect(sel().activeKey).toBe(key('b'))

      act1(() => sel().click(key('d'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd']) // anchor b, the range replaces the selection
      expect(sel().anchor).toBe(key('b'))
      expect(sel().activeKey).toBe(key('d'))
    })

    it('Ctrl and ⌘ do the same', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('a'), { metaKey: true }))
      act1(() => sel().click(key('c'), { ctrlKey: true }))
      expect(picked()).toEqual(['a', 'c'])
      act1(() => sel().click(key('a'), { metaKey: true }))
      expect(picked()).toEqual(['c'])
    })

    it('a range runs both ways, in list order', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('d'), {}))
      act1(() => sel().click(key('b'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd'])
      expect(sel().anchor).toBe(key('d'))
    })

    it('Ctrl+Shift adds the range to what is selected, keeping the anchor', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { ctrlKey: true })) // a, c; anchor c
      act1(() => sel().click(key('e'), { ctrlKey: true, shiftKey: true }))
      expect(sorted(picked())).toEqual(['a', 'c', 'd', 'e'])
      expect(sel().anchor).toBe(key('c'))
      expect(sel().activeKey).toBe(key('e'))
      act1(() => sel().click(key('b'), { metaKey: true, shiftKey: true }))
      expect(sorted(picked())).toEqual(['a', 'b', 'c', 'd', 'e'])
    })
  })

  describe('toggle', () => {
    it('flips the item; it is active and the anchor', () => {
      const { sel, picked } = setup()
      act1(() => sel().toggle(key('c')))
      expect(picked()).toEqual(['c'])
      act1(() => sel().toggle(key('d')))
      expect(sorted(picked())).toEqual(['c', 'd'])
      act1(() => sel().toggle(key('c')))
      expect(picked()).toEqual(['d'])
      expect(sel().anchor).toBe(key('c'))
      expect(sel().activeKey).toBe(key('c'))
    })

    it('with shift adds the range from the anchor and keeps the anchor (the checkbox Shift-click)', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      act1(() => sel().click(key('b'), { ctrlKey: true }))
      act1(() => sel().click(key('d'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd'])

      act1(() => sel().toggle(key('e'), true))
      expect(sorted(picked())).toEqual(['b', 'c', 'd', 'e'])
      expect(sel().anchor).toBe(key('b'))
      expect(sel().activeKey).toBe(key('e'))
    })

    it('with shift and no anchor adds just the item, which becomes the anchor', () => {
      const { sel, picked } = setup()
      act1(() => sel().toggle(key('c'), true))
      expect(picked()).toEqual(['c'])
      expect(sel().anchor).toBe(key('c'))
      act1(() => sel().toggle(key('e'), true))
      expect(sorted(picked())).toEqual(['c', 'd', 'e'])
    })
  })

  describe('selectOnly, extendTo and setActive', () => {
    it('selectOnly replaces the selection; the item is the anchor and active', () => {
      const { sel, picked } = setup()
      act1(() => sel().selectAll())
      act1(() => sel().selectOnly(key('c')))
      expect(picked()).toEqual(['c'])
      expect(sel().anchor).toBe(key('c'))
      expect(sel().activeKey).toBe(key('c'))
    })

    it('extendTo with no anchor selects only that item, and it anchors the next range', () => {
      const { sel, picked } = setup()
      act1(() => sel().extendTo(key('c')))
      expect(picked()).toEqual(['c'])
      expect(sel().activeKey).toBe(key('c'))
      act1(() => sel().extendTo(key('e')))
      expect(picked()).toEqual(['c', 'd', 'e'])
      expect(sel().anchor).toBe(key('c'))
      expect(sel().activeKey).toBe(key('e'))
      act1(() => sel().extendTo(key('b')))
      expect(picked()).toEqual(['b', 'c'])
    })

    it('extendTo with no anchor but an active item (focus arrived by Tab) ranges from the active item', () => {
      const { sel, picked } = setup()
      act1(() => sel().setActive(key('c')))
      expect(sel().anchor).toBeNull()
      act1(() => sel().extendTo(key('e')))
      expect(picked()).toEqual(['c', 'd', 'e'])
      expect(sel().anchor).toBe(key('c'))
      expect(sel().activeKey).toBe(key('e'))
    })

    it('a Shift-click with no anchor but an active item ranges from the active item too', () => {
      const { sel, picked } = setup()
      act1(() => sel().setActive(key('d')))
      act1(() => sel().click(key('b'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd'])
    })

    it('setActive moves the focus only', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('b'), {}))
      const before = sel().selected
      act1(() => sel().setActive(key('d')))
      expect(sel().activeKey).toBe(key('d'))
      expect(sel().anchor).toBe(key('b'))
      expect(sel().selected).toBe(before)
      expect(picked()).toEqual(['b'])
    })

    it('Shift after a focus move ranges from the anchor, not from the focus', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().setActive(key('d')))
      act1(() => sel().extendTo(key('e')))
      expect(picked()).toEqual(['b', 'c', 'd', 'e'])
    })

    it('ignores a key that is not in the list', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('b'), {}))
      const before = sel()
      act1(() => {
        sel().click('doc:zzz', {})
        sel().click('doc:zzz', { ctrlKey: true })
        sel().click('doc:zzz', { shiftKey: true })
        sel().toggle('doc:zzz', true)
        sel().selectOnly('doc:zzz')
        sel().extendTo('doc:zzz')
        sel().setActive('doc:zzz')
      })
      expect(picked()).toEqual(['b'])
      expect(sel()).toBe(before)
    })
  })

  describe('selectAll and clear', () => {
    it('selects every item; clear empties the selection and keeps the active item', () => {
      const { sel } = setup()
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      act1(() => sel().toggle(key('e'), true))
      expect(sel().activeKey).toBe(key('e'))

      act1(() => sel().selectAll())
      expect(sel().selected.size).toBe(5)
      act1(() => sel().clear())
      expect(sel().selected.size).toBe(0)
      expect(sel().activeKey).toBe(key('e'))
      expect(sel().selectedItems).toEqual([])
    })

    it('selectAll keeps the anchor and the active item', () => {
      const { sel } = setup()
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().setActive(key('d')))
      act1(() => sel().selectAll())
      expect(sel().anchor).toBe(key('b'))
      expect(sel().activeKey).toBe(key('d'))
    })

    it('selectAll over no items selects nothing', () => {
      const { sel } = setup({ items: [] })
      const before = sel()
      act1(() => sel().selectAll())
      expect(sel().selected.size).toBe(0)
      expect(sel()).toBe(before)
    })

    it('after a clear the active item is where the next Shift range starts', () => {
      const { sel, picked } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().setActive(key('c')))
      act1(() => sel().clear())
      expect(sel().anchor).toBe(key('c'))
      act1(() => sel().extendTo(key('d')))
      expect(picked()).toEqual(['c', 'd'])
    })

    it('a clear with no active item leaves no anchor either', () => {
      const { sel } = setup()
      act1(() => sel().clear())
      expect(sel().anchor).toBeNull()
      expect(sel().activeKey).toBeNull()
    })
  })

  describe('selectedItems', () => {
    it('are the selected items in list order, whatever order they were selected in', () => {
      const { sel } = setup()
      act1(() => sel().click(key('c'), {}))
      act1(() => sel().click(key('a'), { metaKey: true }))
      expect(ids(sel().selected)).toEqual(['c', 'a']) // selection order
      expect(sel().selectedItems.map((i) => i.key)).toEqual([key('a'), key('c')]) // list order
      expect(sel().selectedItems[0]).toBe(A)
      expect(sel().selectedItems[1]).toBe(C)
    })

    it('are the items as the list gives them now: a refreshed item replaces the old one', () => {
      const { sel, rerender } = setup()
      act1(() => sel().click(key('c'), {}))
      const renamed = toFileItem({ ...C.doc, title: 'renamed.pdf' })
      rerender({ items: [A, B, renamed, D, E], cwdKey: null })
      expect(sel().selectedItems).toEqual([renamed])
      expect(sel().selectedItems[0]).toBe(renamed)
    })
  })

  describe('when the items change', () => {
    it('a key that is gone leaves the selection, the anchor and the active item', () => {
      const { sel, picked, rerender, renders } = setup()
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().click(key('d'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd'])
      act1(() => sel().setActive(key('c')))

      renders.length = 0
      rerender({ items: [A, C, D, E], cwdKey: null })
      expect(picked()).toEqual(['c', 'd'])
      expect(sel().anchor).toBeNull() // b is gone
      expect(sel().activeKey).toBe(key('c'))
      expect(sel().selectedItems.map((i) => i.key)).toEqual([key('c'), key('d')])
      // No render ever showed the gone key, not even the first one.
      expect(renders.length).toBeGreaterThan(0)
      for (const r of renders) expect(r.selected.has(key('b'))).toBe(false)
    })

    it('no render shows a gone key under StrictMode either (renders run twice)', () => {
      const { sel, picked, rerender, renders } = setup({}, StrictMode)
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().click(key('d'), { shiftKey: true }))
      expect(picked()).toEqual(['b', 'c', 'd'])

      renders.length = 0
      rerender({ items: [A, C, D, E], cwdKey: null })
      expect(picked()).toEqual(['c', 'd'])
      expect(renders.length).toBeGreaterThan(0)
      for (const r of renders) expect(r.selected.has(key('b'))).toBe(false)
      for (const r of renders) expect(r.selectedItems.some((i) => i.key === key('b'))).toBe(false)
    })

    it('the active item falls to null when it goes', () => {
      const { sel, rerender } = setup()
      act1(() => sel().click(key('c'), {}))
      rerender({ items: [A, B, D, E], cwdKey: null })
      expect(sel().activeKey).toBeNull()
      expect(sel().anchor).toBeNull()
      expect(sel().selected.size).toBe(0)
    })

    it('an active item that was never selected is dropped too', () => {
      const { sel, rerender } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().setActive(key('e')))
      rerender({ items: [A, B, C, D], cwdKey: null })
      expect(sel().activeKey).toBeNull()
      expect(sel().anchor).toBe(key('a'))
      expect(ids(sel().selected)).toEqual(['a'])
    })

    it('keeps the same Set when nothing was dropped, for the same items or a new array of them', () => {
      const { sel, rerender } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      const before = sel().selected
      const beforeAll = sel()

      rerender({ items: ITEMS, cwdKey: null })
      expect(sel().selected).toBe(before)
      expect(sel()).toBe(beforeAll)

      rerender({ items: [...ITEMS], cwdKey: null })
      expect(sel().selected).toBe(before)

      rerender({ items: [...ITEMS].reverse(), cwdKey: null }) // a re-sort drops nothing either
      expect(sel().selected).toBe(before)
      expect(ids(sel().selected)).toEqual(['a', 'b', 'c'])
      // ...and the selected items follow the new order.
      expect(sel().selectedItems.map((i) => i.id)).toEqual(['c', 'b', 'a'])
    })

    it('a new Set when something was dropped', () => {
      const { sel, rerender } = setup()
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      const before = sel().selected
      rerender({ items: [A, C, D, E], cwdKey: null })
      expect(sel().selected).not.toBe(before)
      expect(ids(sel().selected)).toEqual(['a', 'c'])
    })

    it('a page of more items keeps the selection', () => {
      const { sel, rerender, picked } = setup()
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().click(key('d'), { shiftKey: true }))
      const before = sel().selected
      const page2 = [file('f'), file('g')]
      rerender({ items: [...ITEMS, ...page2], cwdKey: null })
      expect(sel().selected).toBe(before)
      expect(picked()).toEqual(['b', 'c', 'd'])
      expect(sel().anchor).toBe(key('b'))
      // The new page is part of the list now: a range and select all reach it.
      act1(() => sel().extendTo('doc:g'))
      expect(picked()).toEqual(['b', 'c', 'd', 'e', 'f', 'g'])
      act1(() => sel().selectAll())
      expect(sel().selected.size).toBe(7)
    })

    it('an item that is hidden and comes back is not selected again', () => {
      // A key that leaves `items` (a reload without it, say) is dropped for good; the explorer's
      // provider passes the full list, so an item it merely hides while it moves is never dropped.
      const { sel, rerender, picked } = setup()
      act1(() => sel().selectAll())
      rerender({ items: [A, B, D, E], cwdKey: null })
      expect(picked()).toEqual(['a', 'b', 'd', 'e'])
      expect(sel().selectedItems.map((i) => i.id)).toEqual(['a', 'b', 'd', 'e'])
      rerender({ items: ITEMS, cwdKey: null })
      expect(picked()).toEqual(['a', 'b', 'd', 'e'])
    })

    it('a range after items went reads the list as it is now', () => {
      const { sel, rerender, picked } = setup()
      act1(() => sel().click(key('a'), {}))
      rerender({ items: [A, B, D, E], cwdKey: null }) // c is hidden
      act1(() => sel().click(key('d'), { shiftKey: true }))
      expect(picked()).toEqual(['a', 'b', 'd'])
    })

    it('an emptied list empties the selection', () => {
      const { sel, rerender } = setup()
      act1(() => sel().selectAll())
      act1(() => sel().setActive(key('c')))
      rerender({ items: [], cwdKey: null })
      expect(sel().selected.size).toBe(0)
      expect(sel().selectedItems).toEqual([])
      expect(sel().activeKey).toBeNull()
    })
  })

  describe('when the folder changes', () => {
    it('the selection, the anchor and the active item are cleared', () => {
      const { sel, rerender, renders } = setup({ cwdKey: 'x' })
      act1(() => sel().click(key('b'), {}))
      act1(() => sel().click(key('d'), { shiftKey: true }))

      renders.length = 0
      rerender({ items: ITEMS, cwdKey: 'other' })
      expect(sel().selected.size).toBe(0)
      expect(sel().anchor).toBeNull()
      expect(sel().activeKey).toBeNull()
      expect(sel().selectedItems).toEqual([])
      for (const r of renders) expect(r.selected.size).toBe(0)
    })

    it('does not come back with the old folder', () => {
      const { sel, rerender } = setup({ cwdKey: 'x' })
      act1(() => sel().click(key('b'), {}))
      rerender({ items: ITEMS, cwdKey: 'other' })
      rerender({ items: ITEMS, cwdKey: 'x' })
      expect(sel().selected.size).toBe(0)
    })

    it('the workspace root (null) is a folder like any other', () => {
      const { sel, rerender } = setup({ cwdKey: null })
      act1(() => sel().click(key('b'), {}))
      rerender({ items: ITEMS, cwdKey: 'x' })
      expect(sel().selected.size).toBe(0)
      act1(() => sel().click(key('c'), {}))
      rerender({ items: ITEMS, cwdKey: null })
      expect(sel().selected.size).toBe(0)
    })

    it('a change of folder and of items together starts empty', () => {
      const { sel, rerender } = setup({ cwdKey: 'x' })
      act1(() => sel().selectAll())
      rerender({ items: [A, B], cwdKey: 'y' })
      expect(sel().selected.size).toBe(0)
      expect(sel().anchor).toBeNull()
    })

    it('selecting in the new folder works as usual', () => {
      const { sel, rerender, picked } = setup({ cwdKey: 'x' })
      act1(() => sel().selectAll())
      rerender({ items: [A, B, C], cwdKey: 'y' })
      act1(() => sel().click(key('a'), {}))
      act1(() => sel().click(key('c'), { shiftKey: true }))
      expect(picked()).toEqual(['a', 'b', 'c'])
    })

    it('the same folder keeps the Set', () => {
      const { sel, rerender } = setup({ cwdKey: 'x' })
      act1(() => sel().click(key('b'), {}))
      const before = sel().selected
      rerender({ items: ITEMS, cwdKey: 'x' })
      expect(sel().selected).toBe(before)
    })
  })

  describe('identity', () => {
    it('selectOnly on the only selected item changes nothing', () => {
      const { sel } = setup()
      act1(() => sel().click(key('c'), {}))
      const before = sel()
      act1(() => sel().selectOnly(key('c')))
      expect(sel()).toBe(before)
    })

    it('a clear with nothing selected and no active item changes nothing', () => {
      const { sel } = setup()
      const before = sel()
      act1(() => sel().clear())
      expect(sel()).toBe(before)
    })

    it('the actions keep their identity while the items do, and when they change', () => {
      const { sel, rerender } = setup()
      const first = sel()
      act1(() => sel().click(key('c'), {}))
      rerender({ items: ITEMS, cwdKey: null })
      const later = sel()
      expect(later.click).toBe(first.click)
      expect(later.toggle).toBe(first.toggle)
      expect(later.selectOnly).toBe(first.selectOnly)
      expect(later.extendTo).toBe(first.extendTo)
      expect(later.setActive).toBe(first.setActive)
      expect(later.selectAll).toBe(first.selectAll)
      expect(later.clear).toBe(first.clear)

      // A different `items` (an item went, a page arrived) rebuilds no action either...
      rerender({ items: [A, C, D, E, file('f')], cwdKey: null })
      const changed = sel()
      for (const name of ['click', 'toggle', 'selectOnly', 'extendTo', 'setActive', 'selectAll', 'clear'] as const) {
        expect(changed[name]).toBe(first[name])
      }
      // ...and the first-built actions still work on the list as it is now.
      act1(() => first.extendTo('doc:f'))
      expect(ids(changed.selected)).toEqual(['c'])
      expect(ids(sel().selected)).toEqual(['c', 'd', 'e', 'f'])
      act1(() => first.selectAll())
      expect(sel().selected.size).toBe(5)
    })

    it('an action called from a child layout effect in the commit that changes the items sees the new items', () => {
      // The model is written in an insertion effect, ahead of every layout effect of the commit. (A
      // layout effect in the hook would run after its children's, and the action would read the
      // old list.)
      const out: { current?: ExplorerSelection } = {}
      function Child({ selection, fire }: { selection: ExplorerSelection; fire: boolean }) {
        useLayoutEffect(() => {
          if (fire) selection.selectOnly(key('b'))
        }, [selection, fire])
        return null
      }
      function Harness({ items, fire }: { items: ExplorerItem[]; fire: boolean }) {
        const selection = useExplorerSelection(items, null)
        out.current = selection
        return <Child selection={selection} fire={fire} />
      }
      const view = render(<Harness items={[A, C, D, E]} fire={false} />)
      // b is not in the list yet: acting on it does nothing.
      act(() => out.current!.selectOnly(key('b')))
      expect(out.current!.selected.size).toBe(0)

      // The commit that brings b in is also the one whose child layout effect acts on it.
      act(() => view.rerender(<Harness items={ITEMS} fire />))
      expect(ids(out.current!.selected)).toEqual(['b'])
    })

    it('the first-built actions do not see a key that has left the list', () => {
      const { sel, rerender } = setup()
      const first = sel()
      rerender({ items: [A, C, D, E], cwdKey: null }) // b is gone
      act1(() => first.selectOnly(key('b')))
      expect(sel().selected.size).toBe(0)
    })

    it('a caller that passes a new array of the same items every render gets no extra renders and keeps the Set', () => {
      const renders: ExplorerSelection[] = []
      const hook = renderHook(() => {
        const selection = useExplorerSelection([...ITEMS], null)
        renders.push(selection)
        return selection
      })
      act(() => hook.result.current.click(key('b'), {}))
      act(() => hook.result.current.click(key('d'), { ctrlKey: true }))
      const before = hook.result.current.selected
      expect(ids(before)).toEqual(['b', 'd'])

      // An action that changes nothing (the focus is already on d) leaves the Set alone and renders
      // at most once more (React may run the component before it bails out); a plain re-render
      // keeps the Set too, although `items` is a new array each time.
      renders.length = 0
      act(() => hook.result.current.setActive(key('d')))
      expect(renders.length).toBeLessThanOrEqual(1)
      hook.rerender()
      expect(hook.result.current.selected).toBe(before)
      expect(renders.every((r) => r.selected === before)).toBe(true)

      // An action that changes the selection renders once more, not in a loop.
      renders.length = 0
      act(() => hook.result.current.toggle(key('e')))
      expect(renders.length).toBeLessThanOrEqual(2)
      expect(sorted(ids(hook.result.current.selected))).toEqual(['b', 'd', 'e'])
    })

    it('an empty selection hands out one array, however often it renders', () => {
      const { sel, rerender } = setup()
      const first = sel().selectedItems
      rerender({ items: [...ITEMS], cwdKey: null })
      expect(sel().selectedItems).toBe(first)
      act1(() => sel().click(key('c'), {}))
      act1(() => sel().clear())
      expect(sel().selectedItems).toBe(first)
    })
  })
})
