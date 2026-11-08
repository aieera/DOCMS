import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { ClauseList } from '../ClauseList'
import { THREE, row, rows, setup } from './clauseListHarness'

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('<ClauseList> roving focus', () => {
  const tabStops = () => rows().filter((b) => b.tabIndex === 0).map((b) => b.textContent)

  it('has one tab stop: the selected row, else the first', () => {
    const { rerender, element } = setup({ selectedId: 'c-3' })
    expect(tabStops()).toEqual(['Confidentiality'])
    expect(rows().every((b) => b.tabIndex === 0 || b.tabIndex === -1)).toBe(true)
    rerender(element({ selectedId: undefined }))
    expect(tabStops()).toEqual(['Governing law'])
    rerender(element({ selectedId: 'gone' }))
    expect(tabStops()).toEqual(['Governing law'])
  })

  it('carries data-clause-id on each row button', () => {
    setup()
    expect(rows().map((b) => b.getAttribute('data-clause-id'))).toEqual(['c-1', 'c-2', 'c-3'])
  })

  it('Tab lands on the selected row, and a second Tab leaves the list', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button type="button">before</button>
        <ClauseList
          items={THREE}
          selectedId="c-2"
          onSelect={vi.fn()}
          isLoading={false}
          isError={false}
          onRetry={vi.fn()}
          emptyKind="library"
          onClearFilters={vi.fn()}
          onCreate={vi.fn()}
        />
        <button type="button">after</button>
      </>,
    )
    await user.click(screen.getByRole('button', { name: 'before' }))
    await user.tab()
    expect(row('Indemnification — mutual')).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'after' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(row('Indemnification — mutual')).toHaveFocus()
  })

  it('ArrowDown and ArrowUp move focus without selecting, and stop at the ends', async () => {
    const user = userEvent.setup()
    const { onSelect } = setup()
    row('Governing law').focus()
    await user.keyboard('{ArrowDown}')
    expect(row('Indemnification — mutual')).toHaveFocus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(row('Confidentiality')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(row('Indemnification — mutual')).toHaveFocus()
    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(row('Governing law')).toHaveFocus()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('the tab stop follows focus, so Shift+Tab back into the list lands where you were', async () => {
    const user = userEvent.setup()
    setup()
    row('Governing law').focus()
    await user.keyboard('{ArrowDown}')
    expect(tabStops()).toEqual(['Indemnification — mutual'])
  })

  it('Home and End jump to the first and last row, without selecting', async () => {
    const user = userEvent.setup()
    const { onSelect } = setup()
    row('Indemnification — mutual').focus()
    await user.keyboard('{End}')
    expect(row('Confidentiality')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(row('Governing law')).toHaveFocus()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('Enter and Space select the focused row', async () => {
    const user = userEvent.setup()
    const { onSelect } = setup()
    row('Indemnification — mutual').focus()
    await user.keyboard('{Enter}')
    expect(onSelect).toHaveBeenLastCalledWith('c-2')
    await user.keyboard('{ArrowDown}')
    await user.keyboard(' ')
    expect(onSelect).toHaveBeenLastCalledWith('c-3')
    expect(onSelect).toHaveBeenCalledTimes(2)
  })

  it('leaves Ctrl and Cmd arrows to the browser', async () => {
    const user = userEvent.setup()
    setup()
    row('Governing law').focus()
    await user.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(row('Governing law')).toHaveFocus()
  })

  it('focusRow(id) focuses that row and returns true; an unknown id returns false and moves nothing', () => {
    const { handle } = setup()
    let ok = false
    act(() => { ok = handle.current!.focusRow('c-3') })
    expect(ok).toBe(true)
    expect(row('Confidentiality')).toHaveFocus()
    act(() => { ok = handle.current!.focusRow('nope') })
    expect(ok).toBe(false)
    expect(row('Confidentiality')).toHaveFocus()
  })

  it('focus() focuses the tab stop: the selected row', () => {
    const { handle } = setup({ selectedId: 'c-2' })
    act(() => handle.current!.focus())
    expect(row('Indemnification — mutual')).toHaveFocus()
  })

  it('focus() does nothing on an empty list', () => {
    const { handle } = setup({ items: [], emptyKind: 'library' })
    expect(() => act(() => handle.current!.focus())).not.toThrow()
    expect(handle.current!.focusRow('c-1')).toBe(false)
  })

  it('falls back to the selected row once focus has left the list', async () => {
    const user = userEvent.setup()
    render(
      <>
        <ClauseList
          items={THREE}
          selectedId="c-1"
          onSelect={vi.fn()}
          isLoading={false}
          isError={false}
          onRetry={vi.fn()}
          emptyKind="library"
          onClearFilters={vi.fn()}
          onCreate={vi.fn()}
        />
        <button type="button">after</button>
      </>,
    )
    act(() => row('Confidentiality').focus())
    expect(tabStops()).toEqual(['Confidentiality'])
    await user.click(screen.getByRole('button', { name: 'after' }))
    expect(tabStops()).toEqual(['Governing law'])
  })
})

