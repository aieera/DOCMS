import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { afterMenuClose, MENU_CLOSE_FALLBACK_MS } from '@/lib/afterMenuClose'

// A menu as Radix draws it: a [role=menu] named by its trigger, with the chosen
// item focused when `onSelect` runs.
function menuOf(trigger: HTMLElement) {
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-labelledby', trigger.id)
  const item = document.createElement('div')
  item.setAttribute('role', 'menuitem')
  item.tabIndex = -1
  menu.appendChild(item)
  document.body.appendChild(menu)
  item.focus()
  return { menu, item }
}

describe('afterMenuClose', () => {
  let trigger: HTMLButtonElement

  beforeEach(() => {
    vi.useFakeTimers()
    trigger = document.createElement('button')
    trigger.id = 'kebab'
    document.body.appendChild(trigger)
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('opens at once when the focused element is not in a menu', () => {
    const open = vi.fn()
    trigger.focus()
    afterMenuClose(open)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens at once when the menu names no trigger that exists', () => {
    const open = vi.fn()
    trigger.id = 'something-else'
    menuOf(trigger)
    trigger.id = 'kebab'
    afterMenuClose(open)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('waits for the menu to give focus back to its trigger, then opens once', () => {
    const open = vi.fn()
    const { menu } = menuOf(trigger)
    afterMenuClose(open)
    expect(open).not.toHaveBeenCalled()

    // Radix: the menu unmounts, then focuses its trigger.
    menu.remove()
    trigger.focus()
    expect(open).toHaveBeenCalledTimes(1)

    // The fallback timer is gone, and a second focus does not reopen it.
    trigger.blur()
    trigger.focus()
    vi.advanceTimersByTime(MENU_CLOSE_FALLBACK_MS * 2)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens anyway after the fallback delay when the trigger never takes focus', () => {
    const open = vi.fn()
    menuOf(trigger)
    afterMenuClose(open)
    vi.advanceTimersByTime(MENU_CLOSE_FALLBACK_MS - 1)
    expect(open).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(1)

    // A late focus must not open it a second time.
    trigger.focus()
    expect(open).toHaveBeenCalledTimes(1)
  })
})

// A context menu as Radix draws it: a [role=menu] with no trigger to name, portalled to <body>,
// the chosen item focused when `onSelect` runs. The element that had focus when it opened (the
// row) sits outside it and takes focus back when the menu has gone.
describe('afterMenuClose: a menu with no trigger (a context menu)', () => {
  let row: HTMLElement
  let menu: HTMLElement
  let item: HTMLElement
  let other: HTMLElement

  beforeEach(() => {
    vi.useFakeTimers()
    row = document.createElement('div')
    row.tabIndex = 0
    other = document.createElement('button')
    document.body.append(row, other)
    menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    item = document.createElement('div')
    item.setAttribute('role', 'menuitem')
    item.tabIndex = -1
    const sibling = document.createElement('div')
    sibling.setAttribute('role', 'menuitem')
    sibling.tabIndex = -1
    menu.append(item, sibling)
    document.body.appendChild(menu)
    item.focus()
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('waits for focus to leave the menu, then opens once', () => {
    const open = vi.fn()
    afterMenuClose(open)
    expect(open).not.toHaveBeenCalled()

    // Radix: the menu unmounts, then focus goes back to the row.
    menu.remove()
    row.focus()
    expect(open).toHaveBeenCalledTimes(1)

    // The fallback timer is gone, and a second focus does not reopen it.
    other.focus()
    row.focus()
    vi.advanceTimersByTime(MENU_CLOSE_FALLBACK_MS * 2)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('does not take focus moving inside the menu for the menu closing', () => {
    const open = vi.fn()
    afterMenuClose(open)
    const sibling = menu.querySelectorAll<HTMLElement>('[role="menuitem"]')[1]
    sibling.focus()
    expect(open).not.toHaveBeenCalled()
    row.focus()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('opens anyway after the fallback delay when focus never comes back', () => {
    const open = vi.fn()
    afterMenuClose(open)
    vi.advanceTimersByTime(MENU_CLOSE_FALLBACK_MS - 1)
    expect(open).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(1)

    // A late focus must not open it a second time, and the listener is gone.
    row.focus()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('stops listening once it has opened', () => {
    const open = vi.fn()
    const remove = vi.spyOn(document, 'removeEventListener')
    afterMenuClose(open)
    row.focus()
    expect(remove).toHaveBeenCalledWith('focusin', expect.any(Function))
    remove.mockRestore()
  })

  it('opens at once when focus is not in a menu at all', () => {
    const open = vi.fn()
    other.focus()
    afterMenuClose(open)
    expect(open).toHaveBeenCalledTimes(1)
  })
})

