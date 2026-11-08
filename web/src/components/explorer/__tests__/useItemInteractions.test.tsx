import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { toFileItem } from '@/components/explorer/explorerItem'

import { useItemInteractions } from '../useItemInteractions'
import { makeDoc, renderWithExplorer } from './harness'

// The hook is what a row and a tile share. It is tried here on a bare element with controls inside.

const D1 = toFileItem(makeDoc({ id: 'd1' }))

function Item() {
  const { setNodeRef, props } = useItemInteractions(D1)
  return (
    <div ref={setNodeRef} {...props} data-testid="item">
      <span data-testid="plain">name</span>
      <span data-testid="own" data-item-control="">
        box
      </span>
      <button type="button">button</button>
      <a href="#x">link</a>
      <input aria-label="input" />
      <span role="checkbox" aria-checked="false" data-testid="checkbox" />
    </div>
  )
}

describe('useItemInteractions', () => {
  it('selects on a click and opens on a double click, anywhere on the item', async () => {
    const { value } = await renderWithExplorer(<Item />)
    fireEvent.click(screen.getByTestId('plain'))
    expect(value.selection.click).toHaveBeenCalledWith('doc:d1', expect.anything())
    fireEvent.doubleClick(screen.getByTestId('plain'))
    expect(value.openItem).toHaveBeenCalledWith(D1)
  })

  it.each([
    ['an element marked data-item-control', () => screen.getByTestId('own')],
    ['a button', () => screen.getByRole('button', { name: 'button' })],
    ['a link', () => screen.getByRole('link', { name: 'link' })],
    ['an input', () => screen.getByRole('textbox', { name: 'input' })],
    ['a checkbox', () => screen.getByTestId('checkbox')],
  ])('leaves a click and a double click on %s to that control', async (_name, target) => {
    const { value } = await renderWithExplorer(<Item />)
    fireEvent.click(target())
    fireEvent.doubleClick(target())
    expect(value.selection.click).not.toHaveBeenCalled()
    expect(value.openItem).not.toHaveBeenCalled()
  })

  it('tags the element with the item\'s key and sets no tab stop of its own (a row\'s comes from DataTable, a tile has its own)', async () => {
    await renderWithExplorer(<Item />)
    expect(screen.getByTestId('item')).toHaveAttribute('data-explorer-key', 'doc:d1')
    expect(screen.getByTestId('item')).not.toHaveAttribute('tabindex')
  })
})
