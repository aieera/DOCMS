import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem } from '@/components/explorer/explorerItem'
import { ExplorerContext, useExplorer, type ExplorerContextValue } from '@/components/explorer/ExplorerProvider'
import { ItemContextMenu } from '@/components/explorer/ItemContextMenu'
import { makeDoc, makeFolder, renderWithExplorer } from '@/components/explorer/__tests__/harness'

import { useExplorerKeyboard } from '../useExplorerKeyboard'

// The hook on a fixture list under the fake context: every explorer function is a spy, and
// `focusItem` really focuses the element, as the provider's does.

const D1 = toFileItem(makeDoc({ id: 'd1' }))
const D2 = toFileItem(makeDoc({ id: 'd2' }))
const D3 = toFileItem(makeDoc({ id: 'd3' }))
const F1 = toFolderItem(makeFolder({ id: 'f1', name: 'Reports' }))
const ITEMS = [D1, D2, D3, F1]

const row = (id: string) => screen.getByTestId(`row-${id}`)

/** A list region with one focusable row per visible item, plus the controls a real list has beside and inside them. */
function Fixture({ columns = 1, rowExtras }: { columns?: number; rowExtras?: (key: string) => ReactNode }) {
  const { onKeyDown } = useExplorerKeyboard({ columns })
  const { visibleItems, paneRef } = useExplorer()
  return (
    <>
      <div data-testid="list" tabIndex={-1} onKeyDown={onKeyDown}>
        <button type="button">Name</button>
        <button type="button" role="checkbox" aria-checked="false" aria-label="Select all" />
        {visibleItems.map((item) => (
          <div key={item.key} data-testid={`row-${item.id}`} data-explorer-key={item.key} tabIndex={0}>
            {item.name}
            <button type="button" role="checkbox" aria-checked="false" aria-label={`Select ${item.id}`} />
            {rowExtras?.(item.key)}
          </div>
        ))}
      </div>
      <div ref={paneRef}>
        <button type="button">Pane action</button>
      </div>
    </>
  )
}

type Over = Parameters<typeof renderWithExplorer>[1]
const setup = (ui = <Fixture />, value: NonNullable<Over>['value'] = {}, opts: Over = {}) =>
  renderWithExplorer(ui, {
    ...opts,
    value: {
      ...value,
      data: { items: ITEMS, ...value.data },
      selection: { activeKey: 'doc:d1', ...value.selection },
      focusItem: vi.fn((key: string) => {
        document.querySelector<HTMLElement>(`[data-explorer-key="${key}"]`)?.focus()
      }),
    },
  })

/** Every function of the explorer a key could reach. */
function reachable(v: ExplorerContextValue) {
  return [
    v.selection.selectOnly, v.selection.extendTo, v.selection.setActive, v.selection.toggle, v.selection.selectAll, v.selection.clear,
    v.selection.click, v.actions.run, v.quickLook, v.openItem, v.goUp, v.history.up, v.history.back, v.view.setPaneOpen, v.focusItem,
  ]
}
const expectUntouched = (v: ExplorerContextValue) => {
  // `setup` gives `focusItem` an implementation, so check it by its calls like the others.
  for (const fn of reachable(v)) expect(fn).not.toHaveBeenCalled()
}

/** `fireEvent.keyDown` answers false when the key's default was prevented. */
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(el, { key, ...init })

describe('moving', () => {
  it('ArrowDown selects the next item and focuses it', async () => {
    const { value } = await setup()
    row('d1').focus()
    expect(press(row('d1'), 'ArrowDown')).toBe(false)
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d2')
    expect(value.focusItem).toHaveBeenCalledWith('doc:d2')
    expect(row('d2')).toHaveFocus()
  })

  it('ArrowUp, Home and End', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: 'doc:d2' } })
    press(row('d2'), 'ArrowUp')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d1')
    press(row('d2'), 'Home')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d1')
    press(row('d2'), 'End')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('folder:f1')
    expect(value.focusItem).toHaveBeenLastCalledWith('folder:f1')
  })

  it('Shift extends the range', async () => {
    const { value } = await setup()
    press(row('d1'), 'ArrowDown', { shiftKey: true })
    expect(value.selection.extendTo).toHaveBeenCalledWith('doc:d2')
    expect(value.selection.selectOnly).not.toHaveBeenCalled()
    expect(value.focusItem).toHaveBeenCalledWith('doc:d2')
    press(row('d1'), 'End', { shiftKey: true })
    expect(value.selection.extendTo).toHaveBeenLastCalledWith('folder:f1')
  })

  it.each([['ctrlKey'], ['metaKey']])('%s moves only the focus: the selection stays', async (mod) => {
    const { value } = await setup()
    press(row('d1'), 'ArrowDown', { [mod]: true })
    expect(value.selection.setActive).toHaveBeenCalledWith('doc:d2')
    expect(value.selection.selectOnly).not.toHaveBeenCalled()
    expect(value.selection.extendTo).not.toHaveBeenCalled()
    expect(value.focusItem).toHaveBeenCalledWith('doc:d2')
  })

  it('stops at the end of the list but still takes the key', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: 'folder:f1' } })
    expect(press(row('f1'), 'ArrowDown')).toBe(false)
    expect(value.selection.selectOnly).toHaveBeenCalledWith('folder:f1')
  })

  it('walks the items the list draws, not the ones a move is hiding', async () => {
    const { value } = await setup(undefined, { visibleItems: [D1, D3, F1] })
    expect(screen.queryByTestId('row-d2')).not.toBeInTheDocument()
    press(row('d1'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d3')
    press(row('d1'), 'End')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('folder:f1')
  })

  it('an active item that is not listed (hidden, or gone) counts as none: the first item is next', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: 'doc:gone' } })
    press(row('d3'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d1')
  })

  it('a key on the list region itself moves from the active item, or to the first when there is none', async () => {
    const { value, unmount } = await setup(undefined, { selection: { activeKey: 'doc:d2' } })
    expect(press(screen.getByTestId('list'), 'ArrowDown')).toBe(false)
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d3')
    unmount()

    const none = await setup(undefined, { selection: { activeKey: null } })
    press(screen.getByTestId('list'), 'ArrowDown')
    expect(none.value.selection.selectOnly).toHaveBeenCalledWith('doc:d1')
    expect(none.value.focusItem).toHaveBeenCalledWith('doc:d1')
  })

  it('does nothing, and keeps the key, in an empty list', async () => {
    const { value } = await setup(undefined, { data: { items: [] }, selection: { activeKey: null } })
    expect(press(screen.getByTestId('list'), 'ArrowDown')).toBe(true)
    expect(press(screen.getByTestId('list'), 'End')).toBe(true)
    expectUntouched(value)
  })

  it('a held arrow keeps moving', async () => {
    const { value } = await setup()
    press(row('d1'), 'ArrowDown', { repeat: true })
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d2')
  })
})

describe('Tiles', () => {
  const grid = { view: { mode: 'grid' as const, columns: 2 } }

  it('ArrowDown moves a row of tiles, Left and Right one tile', async () => {
    const { value } = await setup(<Fixture columns={2} />, grid)
    press(row('d1'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d3')
    press(row('d1'), 'ArrowRight')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d2')
    press(row('d1'), 'ArrowLeft')
    // Clamped to the first tile: there is nothing before it.
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d1')
  })

  it('moves by the columns it is given, not the ones the view last reported', async () => {
    const { value } = await setup(<Fixture columns={3} />, grid)
    press(row('d1'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('folder:f1')
  })

  it('Left and Right are Details\' own (nothing) in the list view', async () => {
    const { value } = await setup()
    expect(press(row('d1'), 'ArrowRight')).toBe(true)
    expectUntouched(value)
  })

  it('mirrors under an Arabic app: Left is the next tile', async () => {
    const { value } = await setup(<Fixture columns={2} />, { ...grid, selection: { activeKey: 'doc:d2' } }, { lang: 'ar' })
    press(row('d2'), 'ArrowLeft')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d3')
    press(row('d2'), 'ArrowRight')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d1')
    // Up and Down do not mirror.
    press(row('d2'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('folder:f1')
  })

  it('and in an English app Right is the next tile', async () => {
    const { value } = await setup(<Fixture columns={2} />, { ...grid, selection: { activeKey: 'doc:d2' } })
    press(row('d2'), 'ArrowRight')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d3')
  })

  it('leaves Alt+Left and Alt+Right (Back and Forward) to the browser', async () => {
    const { value } = await setup(<Fixture columns={2} />, grid)
    expect(press(row('d1'), 'ArrowLeft', { altKey: true })).toBe(true)
    expect(press(row('d1'), 'ArrowRight', { altKey: true })).toBe(true)
    expectUntouched(value)
  })
})

describe('Space', () => {
  it('opens Quick look on a file and keeps the page from scrolling', async () => {
    const { value } = await setup()
    expect(press(row('d1'), ' ')).toBe(false)
    expect(value.quickLook).toHaveBeenCalledWith('d1')
    expect(value.selection.toggle).not.toHaveBeenCalled()
  })

  it('does nothing on a folder, and still takes the key', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: 'folder:f1' } })
    expect(press(row('f1'), ' ')).toBe(false)
    expectUntouched(value)
  })

  it.each([['ctrlKey'], ['metaKey']])('with %s toggles the active item, on a folder too', async (mod) => {
    const { value } = await setup(undefined, { selection: { activeKey: 'folder:f1' } })
    expect(press(row('f1'), ' ', { [mod]: true })).toBe(false)
    expect(value.selection.toggle).toHaveBeenCalledWith('folder:f1')
    expect(value.quickLook).not.toHaveBeenCalled()
  })

  it('has nothing to open without an active item, and leaves the key alone', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: null } })
    expect(press(screen.getByTestId('list'), ' ')).toBe(true)
    expectUntouched(value)
  })

  it('a held Space opens Quick look once', async () => {
    const { value } = await setup()
    expect(press(row('d1'), ' ', { repeat: true })).toBe(false)
    expect(value.quickLook).not.toHaveBeenCalled()
  })
})

describe('commands', () => {
  it('Enter opens the active item and asks for focus to follow into a folder', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: 'folder:f1' } })
    expect(press(row('f1'), 'Enter')).toBe(false)
    expect(value.openItem).toHaveBeenCalledWith(F1, { focusFirst: true })
  })

  it('Enter on a file opens it', async () => {
    const { value } = await setup()
    press(row('d1'), 'Enter')
    expect(value.openItem).toHaveBeenCalledWith(D1, { focusFirst: true })
  })

  it('Enter with no active item opens nothing', async () => {
    const { value } = await setup(undefined, { selection: { activeKey: null } })
    expect(press(screen.getByTestId('list'), 'Enter')).toBe(true)
    expectUntouched(value)
  })

  it('Alt+Enter opens the pane and moves focus to its first control on the next frame', async () => {
    const { value } = await setup()
    expect(press(row('d1'), 'Enter', { altKey: true })).toBe(false)
    expect(value.view.setPaneOpen).toHaveBeenCalledWith(true)
    expect(value.openItem).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Pane action' })).not.toHaveFocus()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pane action' })).toHaveFocus())
  })

  it('leaves the frame behind when the list goes away first', async () => {
    const cancel = vi.spyOn(window, 'cancelAnimationFrame')
    const { unmount } = await setup()
    press(row('d1'), 'Enter', { altKey: true })
    unmount()
    expect(cancel).toHaveBeenCalled()
  })

  it('Backspace and Alt+Up go up when there is a folder above, through the provider (which carries focus into the parent)', async () => {
    const { value } = await setup(undefined, { history: { canUp: true } })
    expect(press(row('d1'), 'Backspace')).toBe(false)
    expect(value.goUp).toHaveBeenCalledTimes(1)
    press(row('d1'), 'ArrowUp', { altKey: true })
    expect(value.goUp).toHaveBeenCalledTimes(2)
    // Not `history.up()` itself: that is the Up button's, and moves no focus.
    expect(value.history.up).not.toHaveBeenCalled()
    // Alt+Up is Up, not a move.
    expect(value.selection.selectOnly).not.toHaveBeenCalled()
  })

  it('and do nothing at the workspace root', async () => {
    const { value } = await setup(undefined, { history: { canUp: false } })
    press(row('d1'), 'Backspace')
    press(row('d1'), 'ArrowUp', { altKey: true })
    expect(value.goUp).not.toHaveBeenCalled()
    expect(value.history.up).not.toHaveBeenCalled()
  })

  it('a held Backspace goes up once', async () => {
    const { value } = await setup(undefined, { history: { canUp: true } })
    press(row('d1'), 'Backspace', { repeat: true })
    expect(value.goUp).not.toHaveBeenCalled()
  })

  it('Delete and F2 run the delete and rename commands on the selection', async () => {
    const { value } = await setup()
    expect(press(row('d1'), 'Delete')).toBe(false)
    expect(value.actions.run).toHaveBeenLastCalledWith('delete')
    expect(press(row('d1'), 'F2')).toBe(false)
    expect(value.actions.run).toHaveBeenLastCalledWith('rename')
    expect(value.actions.run).toHaveBeenCalledTimes(2)
  })

  it('a held Delete asks once', async () => {
    const { value } = await setup()
    press(row('d1'), 'Delete', { repeat: true })
    expect(value.actions.run).not.toHaveBeenCalled()
  })

  it.each([['ctrlKey'], ['metaKey']])('%s+A selects all', async (mod) => {
    const { value } = await setup()
    expect(press(row('d1'), 'a', { [mod]: true })).toBe(false)
    expect(value.selection.selectAll).toHaveBeenCalledTimes(1)
  })

  it('Ctrl+A on an Arabic keyboard layout selects all (the physical key)', async () => {
    const { value } = await setup()
    press(row('d1'), 'ش', { ctrlKey: true, code: 'KeyA' })
    expect(value.selection.selectAll).toHaveBeenCalledTimes(1)
  })

  it('Escape clears the selection', async () => {
    const { value } = await setup()
    expect(press(row('d1'), 'Escape')).toBe(false)
    expect(value.selection.clear).toHaveBeenCalledTimes(1)
  })

  it('leaves the rest to the browser', async () => {
    const { value } = await setup()
    for (const [key, init] of [['Tab', {}], ['x', {}], ['c', { ctrlKey: true }], ['F5', {}], ['Backspace', { ctrlKey: true }]] as const) {
      expect(press(row('d1'), key, init)).toBe(true)
    }
    expectUntouched(value)
  })

  it('does nothing about a key that something nearer already handled', async () => {
    const { value } = await setup()
    // The listener runs at the target, before React's root listener sees the event bubble.
    row('d1').addEventListener('keydown', (e) => e.preventDefault())
    press(row('d1'), 'Delete')
    press(row('d1'), 'ArrowDown')
    expectUntouched(value)
  })
})

/** The `contextmenu` events that reach the document, for the test that is running. */
const heard: (() => void)[] = []
afterEach(() => heard.splice(0).forEach((stop) => stop()))
function listenForContextMenu(): MouseEvent[] {
  const events: MouseEvent[] = []
  const listener = (e: Event) => events.push(e as MouseEvent)
  document.addEventListener('contextmenu', listener)
  heard.push(() => document.removeEventListener('contextmenu', listener))
  return events
}

describe('the context menu', () => {
  const rect = { left: 100, right: 500, top: 40, height: 40, bottom: 80, width: 400, x: 100, y: 40, toJSON: () => ({}) } as DOMRect

  async function openFromKey(key: string, init: KeyboardEventInit, opts: Over = {}) {
    const rendered = await setup(undefined, {}, opts)
    const events = listenForContextMenu()
    vi.spyOn(row('d1'), 'getBoundingClientRect').mockReturnValue(rect)
    const prevented = !press(row('d1'), key, init)
    return { ...rendered, events, prevented }
  }

  it('Shift+F10 opens it on the focused item, 24px in from the start edge and halfway down', async () => {
    const { events, prevented } = await openFromKey('F10', { shiftKey: true })
    expect(prevented).toBe(true)
    expect(events).toHaveLength(1)
    expect(events[0].target).toBe(row('d1'))
    expect(events[0].bubbles).toBe(true)
    expect([events[0].clientX, events[0].clientY]).toEqual([124, 60])
  })

  it('the menu key does the same', async () => {
    const { events } = await openFromKey('ContextMenu', {})
    expect(events).toHaveLength(1)
    expect(events[0].target).toBe(row('d1'))
  })

  it('under an Arabic app the start edge is the right one', async () => {
    const { events } = await openFromKey('F10', { shiftKey: true }, { lang: 'ar' })
    expect([events[0].clientX, events[0].clientY]).toEqual([476, 60])
  })

  it('from the list region it opens on the active item', async () => {
    await setup(undefined, { selection: { activeKey: 'doc:d2' } })
    const events = listenForContextMenu()
    press(screen.getByTestId('list'), 'ContextMenu')
    expect(events.map((e) => e.target)).toEqual([row('d2')])
  })

  it('has nowhere to open without an active item', async () => {
    await setup(undefined, { selection: { activeKey: null } })
    const events = listenForContextMenu()
    press(screen.getByTestId('list'), 'ContextMenu')
    expect(events).toHaveLength(0)
  })
})

describe('what it ignores', () => {
  const KEYS: [string, KeyboardEventInit][] = [
    [' ', {}],
    ['Delete', {}],
    ['Backspace', {}],
    ['a', { ctrlKey: true }],
    ['F2', {}],
    ['Enter', {}],
    ['ArrowDown', {}],
    ['Escape', {}],
  ]

  /** Each key on `el`: nothing of the explorer is touched and no default is prevented. */
  function expectIgnored(el: Element, value: ExplorerContextValue) {
    for (const [key, init] of KEYS) expect(press(el, key, init), `${key} on ${el.tagName}`).toBe(true)
    expectUntouched(value)
  }

  it('a field in a portal opened from a row (a rename dialog): the keys bubble through React, not through the list', async () => {
    const { value } = await setup(<Fixture rowExtras={(key) => key === 'doc:d1' && createPortal(<input aria-label="Portal name" />, document.body)} />)
    const input = screen.getByRole('textbox', { name: 'Portal name' })
    expect(screen.getByTestId('list')).not.toContainElement(input)
    expectIgnored(input, value)
  })

  it('an item-shaped element in a portal (a drag overlay\'s copy of a row) is not an item of this list', async () => {
    const { value } = await setup(
      <Fixture
        rowExtras={(key) =>
          key === 'doc:d1' &&
          createPortal(<div data-explorer-key="doc:d1" tabIndex={0} data-testid="ghost" />, document.body)
        }
      />,
    )
    const ghost = screen.getByTestId('ghost')
    expect(screen.getByTestId('list')).not.toContainElement(ghost)
    expectIgnored(ghost, value)
  })

  it('an item that is itself being edited keeps its keys', async () => {
    const { value } = await setup()
    const editing = document.createElement('div')
    editing.setAttribute('data-explorer-key', 'doc:d1')
    editing.setAttribute('contenteditable', 'true')
    editing.tabIndex = 0
    screen.getByTestId('list').appendChild(editing)
    expectIgnored(editing, value)
  })

  it('a menu or dialog item in a portal opened from a row', async () => {
    const { value } = await setup(
      <Fixture
        rowExtras={(key) =>
          key === 'doc:d1' &&
          createPortal(
            <div role="menu" aria-label="Item menu">
              <div role="menuitem" tabIndex={0}>
                Rename
              </div>
            </div>,
            document.body,
          )
        }
      />,
    )
    expectIgnored(screen.getByRole('menuitem', { name: 'Rename' }), value)
  })

  it.each([
    ['an input', <input key="i" aria-label="Field" />, () => screen.getByRole('textbox', { name: 'Field' })],
    ['a textarea', <textarea key="t" aria-label="Notes" />, () => screen.getByRole('textbox', { name: 'Notes' })],
    ['a select', <select key="s" aria-label="Kind"><option>One</option></select>, () => screen.getByRole('combobox', { name: 'Kind' })],
    ['an editable element', <div key="e" contentEditable suppressContentEditableWarning data-testid="editable" tabIndex={0} />, () => screen.getByTestId('editable')],
  ])('%s inside a row', async (_name, field, find) => {
    const { value } = await setup(<Fixture rowExtras={(key) => key === 'doc:d1' && field} />)
    expectIgnored(find(), value)
  })

  it('a field inside the list, outside the rows', async () => {
    const { value } = await setup()
    const field = document.createElement('input')
    field.setAttribute('aria-label', 'Loose field')
    screen.getByTestId('list').appendChild(field)
    expectIgnored(field, value)
  })

  it.each([['menu'], ['dialog'], ['alertdialog']])('an element inside role="%s" in the list', async (role) => {
    const { value } = await setup()
    const overlay = document.createElement('div')
    overlay.setAttribute('role', role)
    const item = document.createElement('div')
    item.setAttribute('data-explorer-key', 'doc:d1')
    item.tabIndex = 0
    overlay.appendChild(item)
    screen.getByTestId('list').appendChild(overlay)
    expectIgnored(item, value)
    const control = document.createElement('button')
    overlay.appendChild(control)
    expectIgnored(control, value)
  })

  it('the controls around the items: a sort header, Select all and a row\'s checkbox', async () => {
    const { value } = await setup()
    // Enter on the Name header sorts (the browser clicks it), Space on Select all toggles it.
    expect(press(screen.getByRole('button', { name: 'Name' }), 'Enter')).toBe(true)
    expect(press(screen.getByRole('checkbox', { name: 'Select all' }), ' ')).toBe(true)
    expect(press(screen.getByRole('checkbox', { name: 'Select d2' }), ' ')).toBe(true)
    expect(press(screen.getByRole('checkbox', { name: 'Select d2' }), 'Enter')).toBe(true)
    expectIgnored(screen.getByRole('checkbox', { name: 'Select all' }), value)
    expectIgnored(screen.getByRole('button', { name: 'Name' }), value)
    expect(value.openItem).not.toHaveBeenCalled()
    expect(value.quickLook).not.toHaveBeenCalled()
  })

  it('anything inside an item that is not the item', async () => {
    const { value } = await setup(<Fixture rowExtras={(key) => key === 'doc:d1' && <a href="#x" data-testid="inner">link</a>} />)
    expectIgnored(screen.getByTestId('inner'), value)
  })

  it('a key pressed outside the list', async () => {
    const { value } = await setup(
      <>
        <Fixture />
        <button type="button">Outside</button>
      </>,
    )
    expectIgnored(screen.getByRole('button', { name: 'Outside' }), value)
  })

  it('takes the keys of the list element itself, a grid or a listbox in it', async () => {
    const { value } = await setup()
    const grid = document.createElement('div')
    grid.setAttribute('role', 'grid')
    grid.tabIndex = -1
    screen.getByTestId('list').appendChild(grid)
    expect(press(grid, 'ArrowDown')).toBe(false)
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d2')
  })
})

describe('input methods', () => {
  it('ignores a key that belongs to an input method: composing text, or the browser\'s Process placeholder', async () => {
    const { value } = await setup()
    for (const [key, init] of [
      ['Delete', { isComposing: true }],
      ['ArrowDown', { isComposing: true }],
      ['Enter', { isComposing: true }],
      ['Process', {}],
      ['Enter', { key: 'Process' }],
    ] as const) {
      expect(press(row('d1'), key, init), `${key} ${JSON.stringify(init)}`).toBe(true)
    }
    expectUntouched(value)
    // The same keys outside a composition are the explorer's.
    expect(press(row('d1'), 'ArrowDown')).toBe(false)
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d2')
  })
})

describe('a context menu opened from a row', () => {
  /** Every row is a real `ItemContextMenu` trigger; its menu is a portal that React still bubbles through the list. */
  function MenuList() {
    const { onKeyDown } = useExplorerKeyboard({ columns: 1 })
    const { visibleItems } = useExplorer()
    return (
      <div data-testid="list" tabIndex={-1} onKeyDown={onKeyDown}>
        {visibleItems.map((item) => (
          <ItemContextMenu key={item.key} item={item}>
            <div data-testid={`row-${item.id}`} data-explorer-key={item.key} tabIndex={0}>
              {item.name}
            </div>
          </ItemContextMenu>
        ))}
      </div>
    )
  }

  it('does not hear the keys pressed on its items: Delete, Backspace, Ctrl+A and F2 reach nothing, and Space is the menu\'s own', async () => {
    const { value } = await setup(<MenuList />)
    fireEvent.contextMenu(row('d1'))
    const menu = await screen.findByTestId('document-context-menu')
    // It bubbles through React into the list's handler, but it is not in the list's DOM.
    expect(screen.getByTestId('list')).not.toContainElement(menu)
    const item = (name: string) => within(menu).getByRole('menuitem', { name })

    for (const [key, init] of [['Delete', {}], ['Backspace', {}], ['a', { ctrlKey: true }], ['F2', {}]] as const) {
      expect(press(item('Download'), key, init), key).toBe(true)
    }
    expectUntouched(value)

    // Space activates the item (Rename opens its own dialog); the menu takes the key before the list could.
    press(item('Rename'), ' ')
    expectUntouched(value)
  })

  it('Escape closes the menu and clears nothing', async () => {
    const { value } = await setup(<MenuList />)
    fireEvent.contextMenu(row('d1'))
    const menu = await screen.findByTestId('document-context-menu')
    press(within(menu).getByRole('menuitem', { name: 'Download' }), 'Escape')
    await waitFor(() => expect(screen.queryByTestId('document-context-menu')).not.toBeInTheDocument())
    expectUntouched(value)
  })

  it('does not hear the folder menu either', async () => {
    const { value } = await setup(<MenuList />)
    fireEvent.contextMenu(row('f1'))
    const menu = await screen.findByTestId('folder-context-menu')
    for (const [key, init] of [['Delete', {}], ['Backspace', {}], ['a', { ctrlKey: true }], ['F2', {}]] as const) {
      expect(press(within(menu).getByRole('menuitem', { name: 'Open' }), key, init), key).toBe(true)
    }
    expectUntouched(value)
  })
})

describe('the handler', () => {
  it('keeps its identity across renders, and a key reads the active item of the latest render', async () => {
    const seen: unknown[] = []
    function Inner() {
      const { onKeyDown } = useExplorerKeyboard({ columns: 1 })
      const { visibleItems } = useExplorer()
      useLayoutEffect(() => {
        seen.push(onKeyDown)
      })
      return (
        <div data-testid="list" onKeyDown={onKeyDown}>
          {visibleItems.map((item) => (
            <div key={item.key} data-testid={`row-${item.id}`} data-explorer-key={item.key} tabIndex={0} />
          ))}
        </div>
      )
    }
    // A new context value per render, as the provider makes one whenever the selection changes.
    function Probe() {
      const base = useExplorer()
      const [activeKey, setActiveKey] = useState('doc:d1')
      const next = useMemo(() => ({ ...base, selection: { ...base.selection, activeKey } }), [base, activeKey])
      return (
        <ExplorerContext.Provider value={next}>
          <button type="button" onClick={() => setActiveKey('doc:d3')}>
            Move active
          </button>
          <Inner />
        </ExplorerContext.Provider>
      )
    }
    const { value } = await setup(<Probe />)
    press(row('d1'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('doc:d2')

    fireEvent.click(screen.getByRole('button', { name: 'Move active' }))
    press(row('d1'), 'ArrowDown')
    expect(value.selection.selectOnly).toHaveBeenLastCalledWith('folder:f1')

    expect(seen.length).toBeGreaterThan(1)
    expect(new Set(seen).size).toBe(1)
  })
})
