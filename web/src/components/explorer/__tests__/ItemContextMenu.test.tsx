import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem } from '@/components/explorer/explorerItem'

import { FileDetailsList } from '../FileDetailsList'
import { ItemContextMenu } from '../ItemContextMenu'
import { axeInModes, makeDoc, makeFolder, renderWithExplorer, type DeepPartial } from './harness'
import type { ExplorerContextValue } from '../ExplorerProvider'

// The menus themselves are tested with their components; this is the explorer's use of them: which
// menu a row gets, what Quick look and Open do, and that a secondary click selects the row first.

const D1 = toFileItem(makeDoc({ id: 'd1' }))
const D2 = toFileItem(makeDoc({ id: 'd2' }))
const FOLDER = toFolderItem(makeFolder({ id: 'f1', name: 'Drafts' }))

afterEach(() => {
  vi.restoreAllMocks()
})

const renderList = (over: DeepPartial<ExplorerContextValue> = {}, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<FileDetailsList items={[FOLDER, D1, D2]} />, { ...opts, value: { ...over, data: { items: [FOLDER, D1, D2], ...over.data } } })

const row = (id: string) => screen.getByTestId(`explorer-row-${id}`)
const openMenuOn = async (id: string, testId: string) => {
  fireEvent.contextMenu(row(id))
  return screen.findByTestId(testId)
}
const itemLabels = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent)

describe('ItemContextMenu', () => {
  it('gives a file row the document menu, with Quick look beside the usual actions', async () => {
    await renderList()
    const menu = await openMenuOn('d1', 'document-context-menu')
    const labels = itemLabels(menu)
    expect(labels).toEqual(expect.arrayContaining(['Open', 'Rename', 'Download', 'Share…', 'Quick look', 'Delete']))
    expect(screen.queryByTestId('folder-context-menu')).not.toBeInTheDocument()
  })

  it('Quick look opens that document\'s overlay', async () => {
    const { user, value } = await renderList()
    await openMenuOn('d1', 'document-context-menu')
    await user.click(screen.getByTestId('document-context-action-quick-look'))
    await waitFor(() => expect(value.quickLook).toHaveBeenCalledWith('d1'))
    expect(value.quickLook).toHaveBeenCalledTimes(1)
  })

  it('Open on a file opens that file', async () => {
    const { user, value } = await renderList()
    await openMenuOn('d2', 'document-context-menu')
    await user.click(screen.getByTestId('document-context-action-open'))
    expect(value.openItem).toHaveBeenCalledWith(D2)
  })

  it('gives a folder row the folder menu, which for a member is Open alone', async () => {
    const { user, value } = await renderList({ manage: false })
    const menu = await openMenuOn('f1', 'folder-context-menu')
    expect(itemLabels(menu)).toEqual(['Open'])
    expect(screen.queryByTestId('document-context-menu')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('folder-action-open'))
    expect(value.openItem).toHaveBeenCalledWith(FOLDER)
  })

  it('gives a manager the folder\'s other actions too', async () => {
    await renderList({ manage: true })
    const menu = await openMenuOn('f1', 'folder-context-menu')
    expect(itemLabels(menu)).toEqual(['Open', 'Rename', 'Manage access…', 'Make private', 'Delete'])
  })

  it('selects an unselected row alone before the menu opens', async () => {
    const { value } = await renderList({ selection: { selected: new Set(['doc:d2']) } })
    await openMenuOn('d1', 'document-context-menu')
    expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d1')
  })

  it('keeps the selection when the row is selected already', async () => {
    const { value } = await renderList({ selection: { selected: new Set(['doc:d1', 'doc:d2']) } })
    await openMenuOn('d1', 'document-context-menu')
    expect(value.selection.selectOnly).not.toHaveBeenCalled()
  })

  it('hands focus back to the row when the menu closes', async () => {
    const { user } = await renderList()
    act(() => row('d1').focus())
    await openMenuOn('d1', 'document-context-menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('document-context-menu')).not.toBeInTheDocument())
    expect(row('d1')).toHaveFocus()
  })

  // The menu holds no dialog and runs no call for these: the explorer's actions answer (the command
  // matrix, batching, Undo, the one summary toast, the focus after a removal). The page-level tests
  // (ExplorerInteractions.test.tsx) drive the real actions; this is the hand-over.
  describe('the explorer\'s commands', () => {
    it.each([
      ['rename', 'rename'],
      ['move', 'move'],
      ['share', 'share'],
      ['download', 'download'],
      ['delete', 'delete'],
    ])('a file row\'s %s item runs the %s command on that row', async (key, cmd) => {
      const { user, value } = await renderList()
      act(() => row('d1').focus())
      await openMenuOn('d1', 'document-context-menu')
      await user.click(screen.getByTestId(`document-context-action-${key}`))
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith(cmd, [D1]))
      expect(value.actions.run).toHaveBeenCalledTimes(1)
      // The menu opened no dialog of its own.
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it.each([
      ['rename', 'rename'],
      ['access', 'share'],
      ['delete', 'delete'],
    ])('a folder row\'s %s item runs the %s command on that folder', async (key, cmd) => {
      const { user, value } = await renderList({ manage: true })
      await openMenuOn('f1', 'folder-context-menu')
      await user.click(screen.getByTestId(`folder-action-${key}`))
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith(cmd, [FOLDER]))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('acts on the whole selection when the row is part of it', async () => {
      const { user, value } = await renderList({ selection: { selected: new Set([D1.key, D2.key]) } })
      await openMenuOn('d1', 'document-context-menu')
      await user.click(screen.getByTestId('document-context-action-delete'))
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('delete', [D1, D2]))
    })

    it('acts on the row alone when it is outside the selection', async () => {
      const { user, value } = await renderList({ selection: { selected: new Set([D2.key]) } })
      await openMenuOn('d1', 'document-context-menu')
      await user.click(screen.getByTestId('document-context-action-move'))
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('move', [D1]))
    })

    it('leaves out an item whose command is off for the selection (Rename and Share on two files), as the command bar disables it', async () => {
      await renderList({ selection: { selected: new Set([D1.key, D2.key]) } })
      const menu = await openMenuOn('d1', 'document-context-menu')
      expect(within(menu).queryByTestId('document-context-action-rename')).not.toBeInTheDocument()
      expect(within(menu).queryByTestId('document-context-action-share')).not.toBeInTheDocument()
      for (const key of ['move', 'download', 'delete', 'copy', 'quick-look']) expect(within(menu).getByTestId(`document-context-action-${key}`)).toBeInTheDocument()
    })

    it('leaves out a folder\'s Rename and Manage access on a selection of two', async () => {
      await renderList({ manage: true, selection: { selected: new Set([FOLDER.key, D1.key]) } })
      const menu = await openMenuOn('f1', 'folder-context-menu')
      expect(itemLabels(menu)).toEqual(['Open', 'Make private', 'Delete'])
    })

    it('hands a held document\'s Delete to the explorer too: the matrix answers, the menu has no hint of its own', async () => {
      const held = toFileItem(makeDoc({ id: 'dh', lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }))
      const { user, value } = await renderWithExplorer(<FileDetailsList items={[held]} />, { value: { data: { items: [held] } } })
      fireEvent.contextMenu(screen.getByTestId('explorer-row-dh'))
      const item = await screen.findByTestId('document-context-action-delete')
      expect(item).not.toHaveAttribute('aria-disabled', 'true')
      await user.click(item)
      await waitFor(() => expect(value.actions.run).toHaveBeenCalledWith('delete', [held]))
    })
  })

  it('wraps any element that forwards its props and ref, whatever the item', async () => {
    await renderWithExplorer(
      <ItemContextMenu item={D1}>
        <div data-testid="tile" tabIndex={0}>
          tile
        </div>
      </ItemContextMenu>,
    )
    fireEvent.contextMenu(screen.getByTestId('tile'))
    expect(await screen.findByTestId('document-context-menu')).toBeInTheDocument()
  })

  describe('accessibility', () => {
    // The menu renders in a portal: scan the body (PF-44).
    it('has no axe violations with the file menu open', async () => {
      await axeInModes(async (mode) => {
        const r = await renderList({}, { mode })
        await openMenuOn('d1', 'document-context-menu')
        return { container: document.body, unmount: r.unmount }
      })
    })

    it('has no axe violations with the folder menu open', async () => {
      await axeInModes(async (mode) => {
        const r = await renderList({ manage: true }, { mode })
        await openMenuOn('f1', 'folder-context-menu')
        return { container: document.body, unmount: r.unmount }
      })
    })
  })
})
