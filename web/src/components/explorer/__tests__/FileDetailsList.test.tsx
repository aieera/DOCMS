import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { isolate } from '@/lib/bidi'
import { formatDate, formatFileSize as formatBytes } from '@/lib/formatters'
import { FakeIntersectionObserver } from '@/test/fakeIntersectionObserver'

import { explorerColumns } from '../explorerColumns'
import { FileDetailsList } from '../FileDetailsList'
import { axeInModes, makeDoc, makeFolder, renderExplorerPage, renderWithExplorer, type DeepPartial } from './harness'
import { useExplorer, type ExplorerContextValue } from '../ExplorerProvider'

// Capabilities that are off in the catalogue (BB-304, BB-305); a test turns one on. `can` and
// `Capable` are replaced together: `Capable` calls the module's own `can`, which a spy on the
// export alone does not reach.
const capability = vi.hoisted(() => ({ sortByType: false, rowSuggestionFlag: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) =>
    cap === 'files.sortByType' ? capability.sortByType : cap === 'files.rowSuggestionFlag' ? capability.rowSuggestionFlag : actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

// The last block runs the list under the real provider and data hook, with the API modules mocked.
const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({ getWorkspace: vi.fn(), getFolders: vi.fn(), getFolder: vi.fn() }))
const uploader = vi.hoisted(() => ({ useUpload: vi.fn() }))
vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))

// dnd-kit decides `isOver` and `isDragging` from pointer geometry, which jsdom does not have. The
// mocks keep everything else real and record how the rows register.
const dnd = vi.hoisted(() => ({
  over: false,
  dragging: new Set<string>(),
  droppables: [] as { id: string | number; disabled?: boolean; data?: unknown }[],
  draggables: [] as { id: string; data?: unknown }[],
}))
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      dnd.droppables.push(args)
      return { ...actual.useDroppable(args), isOver: dnd.over }
    },
    useDraggable: (args: Parameters<typeof actual.useDraggable>[0]) => {
      dnd.draggables.push({ id: String(args.id), data: args.data })
      return { ...actual.useDraggable(args), isDragging: dnd.dragging.has(String(args.id)) }
    },
  }
})

beforeEach(() => {
  FakeIntersectionObserver.install()
  // jsdom loads no CSS: the DataTable scroller is a scroller by its class, so say so.
  const style = document.createElement('style')
  style.id = 'test-scroll-css'
  style.textContent = '.overflow-y-auto { overflow-y: auto }'
  document.head.appendChild(style)
})

afterEach(() => {
  FakeIntersectionObserver.uninstall()
  document.getElementById('test-scroll-css')?.remove()
  capability.sortByType = false
  capability.rowSuggestionFlag = false
  dnd.over = false
  dnd.dragging = new Set()
  dnd.droppables = []
  dnd.draggables = []
  vi.restoreAllMocks()
})

/** A size as the DOM reads it for a matcher: the formatter glues its number to the unit with a no-break space. */
const formatFileSize = (bytes: number) => formatBytes(bytes).replace(/\u00A0/g, ' ')

// The folder's counts arrive as JSON strings: 2 documents and 1 subfolder make "3 items".
const FOLDER = toFolderItem(
  makeFolder({ id: 'f1', name: 'Drafts', document_count: '2' as unknown as number, child_folder_count: '1' as unknown as number }),
)
const D1 = toFileItem(makeDoc({ id: 'd1' }))
const D2 = toFileItem(makeDoc({ id: 'd2', total_size_bytes: '2048' as unknown as number }))
const D3 = toFileItem(makeDoc({ id: 'd3' }))
const ITEMS = [FOLDER, D1, D2, D3]

const render = (over: DeepPartial<ExplorerContextValue> = {}, items: ExplorerItem[] = ITEMS, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<FileDetailsList items={items} />, { ...opts, value: { ...over, data: { items, ...over.data } } })

/** A row's checkbox: its name wraps the item's name in bidi isolates ("Select ⁨d1.pdf⁩"). */
const rowBox = (title: string) => screen.getByRole('checkbox', { name: new RegExp(`^Select \\W*${title.replace('.', '\\.')}`) })
const row = (id: string) => screen.getByTestId(`explorer-row-${id}`)
const cell = (id: string, col: string) => row(id).querySelector<HTMLElement>(`[data-col="${col}"]`)!
/** The data rows, in order (the header row and the virtualiser's spacers are not data). */
const dataRows = () => Array.from(document.querySelectorAll<HTMLElement>('tbody tr[data-explorer-key]'))
/** The DataTable's scroll box: the table's parent. */
const scroller = () => (document.querySelector('table') as HTMLTableElement).parentElement as HTMLElement

// jsdom has no layout, so the scroller measures 0px and the virtualiser paints no rows.
function mockViewport(width = 800, height = 420) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
  })
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height)
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width)
}

describe('explorerColumns', () => {
  const t = i18n.getFixedT('en', 'common')
  const columns = (sortable: (id: 'name' | 'modified' | 'size' | 'type') => boolean = () => true) => explorerColumns({ t, sortable })
  const byId = (id: string) => columns().find((c) => c.id === id)!

  it('are name, status, modified, type and size, in that order', () => {
    expect(columns().map((c) => c.id)).toEqual(['name', 'status', 'modified', 'type', 'size'])
  })

  it('drop Status and Type below 680px of list width, Modified below 440px, and end-align Size', () => {
    expect(byId('status').meta).toMatchObject({ hideBelowContainer: 680 })
    expect(byId('type').meta).toMatchObject({ hideBelowContainer: 680 })
    expect(byId('modified').meta).toMatchObject({ hideBelowContainer: 440 })
    expect(byId('size').meta).toMatchObject({ align: 'end' })
    expect(byId('name').meta?.hideBelowContainer).toBeUndefined()
  })

  it('have the widths of the canvas grid; the name takes what is left', () => {
    expect(byId('status').meta?.width).toBe('108px')
    expect(byId('modified').meta?.width).toBe('112px')
    expect(byId('type').meta?.width).toBe('64px')
    expect(byId('size').meta?.width).toBe('80px')
    expect(byId('name').meta?.width).toBeUndefined()
  })

  it('sort by what `sortable` says, and Status never', () => {
    const only = columns((id) => id === 'size')
    expect(only.map((c) => [c.id, c.enableSorting])).toEqual([
      ['name', false],
      ['status', false],
      ['modified', false],
      ['type', false],
      ['size', true],
    ])
    expect(columns(() => true).find((c) => c.id === 'status')?.enableSorting).toBe(false)
  })
})

describe('FileDetailsList', () => {
  describe('the grid', () => {
    it('is a grid named Files, with a row per item in the order given (folders first)', async () => {
      await render()
      expect(screen.getByRole('grid', { name: 'Files' })).toBeInTheDocument()
      expect(dataRows().map((r) => r.getAttribute('data-explorer-key'))).toEqual(['folder:f1', 'doc:d1', 'doc:d2', 'doc:d3'])
      expect(row('f1')).toHaveTextContent('Drafts')
      expect(row('d1')).toHaveTextContent('d1.pdf')
    })

    it('is a frameless flex column that takes the room it is given, so its own box scrolls (SP1 hand-back 7.2)', async () => {
      await render()
      const frame = screen.getByTestId('data-table')
      expect(frame).toHaveClass('flex', 'min-h-0', 'flex-1', 'flex-col')
      expect(frame).not.toHaveClass('rounded-[14px]', 'border', 'shadow-sm')
      expect(scroller()).toHaveClass('overflow-y-auto')
      expect(scroller()).toHaveStyle({ maxHeight: '100%' })
    })

    it('has the header cells Select all, Name, Status, Modified, Type and Size', async () => {
      await render()
      expect(screen.getAllByRole('columnheader').map((h) => h.textContent || h.querySelector('[aria-label]')?.getAttribute('aria-label'))).toEqual([
        'Select all', 'Name', 'Status', 'Modified', 'Type', 'Size',
      ])
      expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeInTheDocument()
    })

    it('shows skeleton rows, and no items, while the list loads', async () => {
      await render({ data: { isLoading: true } })
      expect(screen.getByRole('grid', { name: 'Files' })).toHaveAttribute('aria-busy', 'true')
      expect(document.querySelectorAll('[data-explorer-key]')).toHaveLength(0)
    })

    it('leaves out the items a move is hiding', async () => {
      // The provider's `visibleItems` is data.items minus the moving keys; the list does not draw them either way.
      await render({ actions: { movingKeys: new Set(['doc:d2']) }, visibleItems: [FOLDER, D1, D3] })
      expect(dataRows().map((r) => r.getAttribute('data-explorer-key'))).toEqual(['folder:f1', 'doc:d1', 'doc:d3'])
      expect(screen.queryByTestId('explorer-row-d2')).not.toBeInTheDocument()
    })
  })

  describe('the cells', () => {
    it('name a file by its title, a folder by its name, each isolated for bidi and cut with a title', async () => {
      await render()
      const name = within(cell('d1', 'name')).getByText('d1.pdf')
      expect(name).toHaveAttribute('dir', 'auto')
      // The title is the name alone, isolated: a tooltip that reads the same in either direction.
      expect(name).toHaveAttribute('title', isolate('d1.pdf'))
      expect(name).toHaveClass('truncate')
      expect(within(cell('f1', 'name')).getByText('Drafts')).toHaveAttribute('dir', 'auto')
    })

    it('give the name a medium weight only while the item is selected', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(within(cell('d2', 'name')).getByText('d2.pdf')).toHaveClass('font-medium')
      expect(within(cell('d1', 'name')).getByText('d1.pdf')).not.toHaveClass('font-medium')
    })

    it('lead the name with the type tile at 28px: the folder glyph for a folder, the file kind for a file', async () => {
      await render()
      for (const id of ['f1', 'd1']) {
        const icon = within(cell(id, 'name')).getByTestId('file-type-tile')
        expect(icon).toHaveClass('h-7', 'w-7')
        expect(icon).toHaveAttribute('aria-hidden', 'true')
      }
    })

    it('badge a file with its lifecycle state, and give a folder a muted dash', async () => {
      await render()
      expect(within(cell('d1', 'status')).getByText('Approved')).toBeInTheDocument()
      expect(cell('f1', 'status')).toHaveTextContent('—')
      expect(within(cell('f1', 'status')).queryByTestId('lifecycle-badge')).not.toBeInTheDocument()
    })

    it('print the modified date with the formatter', async () => {
      await render()
      expect(cell('d1', 'modified')).toHaveTextContent(formatDate('2026-01-02T09:00:00Z'))
    })

    it('print the extension in capitals, left to right, and "Folder" for a folder', async () => {
      await render()
      const ext = within(cell('d1', 'type')).getByText('PDF')
      expect(ext).toHaveAttribute('dir', 'ltr')
      expect(ext).toHaveClass('text-xs', 'text-muted-foreground')
      expect(within(cell('f1', 'type')).getByText('Folder')).toBeInTheDocument()
    })

    it('print a dash for a file whose title has no extension', async () => {
      await render({}, [toFileItem(makeDoc({ id: 'n1', title: 'Meeting notes' }))])
      expect(cell('n1', 'type')).toHaveTextContent('—')
    })

    it('print a file\'s size from the item, and a folder\'s items from its counts (strings on the wire)', async () => {
      await render()
      expect(cell('d1', 'size')).toHaveTextContent(formatFileSize(1024))
      expect(cell('d2', 'size')).toHaveTextContent(formatFileSize(2048))
      expect(cell('f1', 'size')).toHaveTextContent('3 items')
    })

    it('mark a file with a pending tag suggestion only where the capability is on', async () => {
      const pending = toFileItem(makeDoc({ id: 'p1', pending_tag_suggestion_count: 2 }))
      const { unmount } = await render({}, [pending])
      expect(screen.queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
      unmount()

      capability.rowSuggestionFlag = true
      await render({}, [pending, D1])
      expect(within(row('p1')).getByText('AI tag suggestion waiting')).toHaveClass('sr-only')
      expect(within(row('d1')).queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
    })

    it('do not mark a file whose suggestion count is 0 or missing, even with the capability on', async () => {
      capability.rowSuggestionFlag = true
      await render({}, [toFileItem(makeDoc({ id: 'z1', pending_tag_suggestion_count: 0 })), D1])
      expect(screen.queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
    })
  })

  describe('sorting', () => {
    it('makes Name, Modified and Size sort buttons, and Status a plain header', async () => {
      await render()
      for (const name of ['Name', 'Modified', 'Size']) expect(screen.getByRole('button', { name })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Status' })).not.toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    })

    it('leaves Type a plain header until the server can sort by it', async () => {
      await render()
      expect(screen.queryByRole('button', { name: 'Type' })).not.toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Type' })).toBeInTheDocument()
    })

    it('makes Type a sort button when the capability is on, and clicking it sorts by type', async () => {
      capability.sortByType = true
      const { user, value } = await render()
      await user.click(screen.getByRole('button', { name: 'Type' }))
      expect(value.view.setSort).toHaveBeenCalledWith('type')
    })

    it.each([
      ['Size', 'size'],
      ['Modified', 'modified'],
      ['Name', 'name'],
    ])('clicking %s calls view.setSort(%s)', async (label, key) => {
      const { user, value } = await render({ view: { sort: 'modified', dir: 'desc' } })
      await user.click(screen.getByRole('button', { name: label }))
      expect(value.view.setSort).toHaveBeenCalledTimes(1)
      expect(value.view.setSort).toHaveBeenCalledWith(key)
    })

    it('a Shift click on a header sorts by that column, not by a second key added to the sort', async () => {
      const { user, value } = await render({ view: { sort: 'name', dir: 'asc' } })
      await user.keyboard('{Shift>}')
      await user.click(screen.getByRole('button', { name: 'Size' }))
      await user.keyboard('{/Shift}')
      expect(vi.mocked(value.view.setSort).mock.calls).toEqual([['size']])
    })

    it('clicking the column that is sorted already asks for it again, and the view flips the direction', async () => {
      const { user, value } = await render({ view: { sort: 'size', dir: 'desc' } })
      await user.click(screen.getByRole('button', { name: 'Size' }))
      await user.click(screen.getByRole('button', { name: 'Size' }))
      await user.click(screen.getByRole('button', { name: 'Size' }))
      // Whichever way the table would have cycled (ascending, off), the answer is the same column.
      expect(vi.mocked(value.view.setSort).mock.calls).toEqual([['size'], ['size'], ['size']])
    })

    it('marks the sorted column with aria-sort in the view\'s direction', async () => {
      await render({ view: { sort: 'modified', dir: 'desc' } })
      expect(screen.getByRole('columnheader', { name: 'Modified' })).toHaveAttribute('aria-sort', 'descending')
      expect(screen.getByRole('columnheader', { name: 'Name' })).not.toHaveAttribute('aria-sort')
    })

    it('shows the rows in the order given: the server and the data hook sort, the table does not', async () => {
      const first = toFileItem(makeDoc({ id: 'zz', title: 'zz.pdf' }))
      const second = toFileItem(makeDoc({ id: 'aa', title: 'aa.pdf' }))
      await render({ view: { sort: 'name', dir: 'asc' } }, [first, second])
      expect(dataRows().map((r) => r.getAttribute('data-explorer-key'))).toEqual(['doc:zz', 'doc:aa'])
    })
  })

  describe('selecting', () => {
    it('a plain click selects through selection.click, with the event', async () => {
      const { user, value } = await render()
      await user.click(row('d1'))
      expect(value.selection.click).toHaveBeenCalledTimes(1)
      expect(value.selection.click).toHaveBeenCalledWith('doc:d1', expect.objectContaining({ shiftKey: false, ctrlKey: false, metaKey: false }))
    })

    it('a Shift click and a Ctrl click pass their modifiers on', async () => {
      const { user, value } = await render()
      await user.keyboard('{Shift>}')
      await user.click(row('d2'))
      await user.keyboard('{/Shift}{Control>}')
      await user.click(row('d3'))
      await user.keyboard('{/Control}')
      expect(value.selection.click).toHaveBeenNthCalledWith(1, 'doc:d2', expect.objectContaining({ shiftKey: true }))
      expect(value.selection.click).toHaveBeenNthCalledWith(2, 'doc:d3', expect.objectContaining({ ctrlKey: true }))
    })

    it('marks the selected rows with aria-selected', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(row('d2')).toHaveAttribute('aria-selected', 'true')
      expect(row('d1')).toHaveAttribute('aria-selected', 'false')
    })

    it('a row checkbox toggles the item (Shift: the range) and is not a row click', async () => {
      const { user, value } = await render()
      await user.click(rowBox('d1.pdf'))
      expect(value.selection.toggle).toHaveBeenLastCalledWith('doc:d1', false)
      await user.keyboard('{Shift>}')
      await user.click(rowBox('d2.pdf'))
      await user.keyboard('{/Shift}')
      expect(value.selection.toggle).toHaveBeenLastCalledWith('doc:d2', true)
      expect(value.selection.click).not.toHaveBeenCalled()
    })

    it('a checkbox that is double-clicked toggles twice and opens nothing', async () => {
      const { user, value } = await render()
      await user.dblClick(rowBox('d1.pdf'))
      expect(value.selection.toggle).toHaveBeenCalledTimes(2)
      expect(value.openItem).not.toHaveBeenCalled()
    })

    it('a double click on the padding of the checkbox cell opens nothing either (it is a control\'s cell, not the item)', async () => {
      const { value } = await render()
      fireEvent.doubleClick(rowBox('d1.pdf').closest('td')!)
      expect(value.openItem).not.toHaveBeenCalled()
      // While the same gesture on a data cell does open it.
      fireEvent.doubleClick(cell('d1', 'size'))
      expect(value.openItem).toHaveBeenCalledWith(D1)
    })

    it('Select all selects every item', async () => {
      const { user, value } = await render()
      await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
      expect(value.selection.selectAll).toHaveBeenCalledTimes(1)
      expect(value.selection.clear).not.toHaveBeenCalled()
    })

    it('Select all, with everything selected, clears the selection', async () => {
      const { user, value } = await render({ selection: { selected: new Set(ITEMS.map((i) => i.key)) } })
      await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
      expect(value.selection.clear).toHaveBeenCalledTimes(1)
      expect(value.selection.selectAll).not.toHaveBeenCalled()
    })

    it('Select all clears even when the selection holds an item a move is hiding', async () => {
      const { user, value } = await render({
        actions: { movingKeys: new Set(['doc:d3']) },
        visibleItems: [FOLDER, D1, D2],
        selection: { selected: new Set(ITEMS.map((i) => i.key)) },
      })
      await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
      expect(value.selection.clear).toHaveBeenCalledTimes(1)
      expect(value.selection.selectAll).not.toHaveBeenCalled()
    })
  })

  describe('opening', () => {
    it('a double click on a folder opens that folder', async () => {
      const { user, value } = await render()
      await user.dblClick(row('f1'))
      expect(value.openItem).toHaveBeenCalledWith(FOLDER)
    })

    it('a double click on a file opens that file', async () => {
      const { user, value } = await render()
      await user.dblClick(row('d2'))
      expect(value.openItem).toHaveBeenCalledWith(D2)
    })

    it('a secondary click selects the row alone unless it is selected already', async () => {
      const { value } = await render({ selection: { selected: new Set(['doc:d2']) } })
      fireEvent.contextMenu(row('d1'))
      expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d1')
      fireEvent.contextMenu(row('d2'))
      expect(value.selection.selectOnly).toHaveBeenCalledTimes(1)
    })
  })

  describe('focus', () => {
    it('keeps one tab stop: the active item, else the first row', async () => {
      const { unmount } = await render({ selection: { activeKey: 'doc:d2' } })
      expect(dataRows().map((r) => r.tabIndex)).toEqual([-1, -1, 0, -1])
      unmount()
      await render()
      expect(dataRows().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1])
    })

    it('falls back to the first row when the active item is not listed', async () => {
      await render({ selection: { activeKey: 'doc:gone' } })
      expect(dataRows().map((r) => r.tabIndex)).toEqual([0, -1, -1, -1])
    })

    it('makes the focused row the active item', async () => {
      const { value } = await render()
      act(() => row('d3').focus())
      expect(value.selection.setActive).toHaveBeenCalledWith('doc:d3')
    })

    it('keeps the checkboxes out of the tab order', async () => {
      await render()
      for (const box of screen.getAllByRole('checkbox').filter((c) => c.getAttribute('aria-label') !== 'Select all')) {
        expect(box).toHaveAttribute('tabindex', '-1')
      }
    })
  })

  describe('drag and drop', () => {
    it('makes every row a drag source carrying its key', async () => {
      await render()
      const ids = new Set(dnd.draggables.map((d) => d.id))
      expect(ids).toEqual(new Set(['folder:f1', 'doc:d1', 'doc:d2', 'doc:d3']))
      expect(dnd.draggables.find((d) => d.id === 'doc:d1')?.data).toMatchObject({ key: 'doc:d1', kind: 'doc', id: 'd1' })
    })

    it('makes only the folder rows drop targets, for their own folder', async () => {
      await render()
      const live = dnd.droppables.filter((d) => !d.disabled)
      expect(live.length).toBeGreaterThan(0)
      expect(live.every((d) => (d.data as { folderId: string }).folderId === 'f1')).toBe(true)
      expect(dnd.droppables.some((d) => d.disabled)).toBe(true)
    })

    it('dims a row that is being dragged', async () => {
      dnd.dragging = new Set(['doc:d2'])
      await render()
      expect(row('d2')).toHaveClass('opacity-40')
      expect(row('d1')).not.toHaveClass('opacity-40')
    })

    it('outlines a folder row that would take the drop in the primary colour', async () => {
      dnd.over = true
      await render({ dnd: { activeDrag: { items: [D1], label: 'd1.pdf', count: 1 } } })
      expect(row('f1')).toHaveClass('outline', 'outline-2', '-outline-offset-2', 'outline-primary')
      expect(row('f1')).not.toHaveClass('cursor-not-allowed')
      // A file is no target: it never draws the outline.
      expect(row('d1')).not.toHaveClass('outline')
    })

    it('outlines a folder row that would refuse the drop in the destructive colour', async () => {
      dnd.over = true
      await render({ dnd: { activeDrag: { items: [FOLDER], label: 'Drafts', count: 1 } } })
      expect(row('f1')).toHaveClass('outline', 'outline-destructive', 'cursor-not-allowed')
      expect(row('f1')).not.toHaveClass('outline-primary')
    })

    it('draws no outline while nothing hovers a row', async () => {
      await render({ dnd: { activeDrag: { items: [D1], label: 'd1.pdf', count: 1 } } })
      expect(row('f1')).not.toHaveClass('outline')
    })
  })

  describe('loading more', () => {
    it('has no footer when every page is loaded', async () => {
      await render()
      expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
      expect(screen.queryByText('Loading more…')).not.toBeInTheDocument()
    })

    it('offers "Load more files" when more pages exist, and clicking it fetches the next', async () => {
      const { user, value } = await render({ data: { hasNextPage: true } })
      await user.click(screen.getByRole('button', { name: 'Load more files' }))
      expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
    })

    it('shows a spinner and "Loading more…" instead of the button while a page is on its way', async () => {
      await render({ data: { hasNextPage: true, isFetchingNextPage: true } })
      expect(screen.getByText('Loading more…')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
    })

    describe('the sentinel is the last row (the footer is outside the scroller)', () => {
      it('is observed against the table\'s scroll box, 840px early, and nothing else is', async () => {
        await render({ data: { hasNextPage: true } })
        expect(FakeIntersectionObserver.live).toHaveLength(1)
        const [observer] = FakeIntersectionObserver.live
        expect(observer.observed).toEqual([row('d3')])
        expect(observer.options?.root).toBe(scroller())
        expect(observer.options?.rootMargin).toBe('0px 0px 840px 0px')
      })

      it('does not watch the footer: a footer that is not intersecting loads nothing', async () => {
        const { value } = await render({ data: { hasNextPage: true } })
        const footer = screen.getByRole('button', { name: 'Load more files' }).parentElement!
        for (const observer of FakeIntersectionObserver.instances) {
          expect(observer.observed.some((el) => footer.contains(el) || el.contains(footer))).toBe(false)
        }
        FakeIntersectionObserver.live[0].fire(false)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
      })

      it('loads the next page once when the last row comes into range', async () => {
        const { value } = await render({ data: { hasNextPage: true } })
        FakeIntersectionObserver.live[0].fire(true)
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('watches no row when there is no next page', async () => {
        await render()
        expect(FakeIntersectionObserver.live).toHaveLength(0)
      })

      it('watches no row once the list has an error: a failed page is retried by hand, not in a loop', async () => {
        const { user, value } = await render({ data: { hasNextPage: true, error: new Error('x') } })
        expect(FakeIntersectionObserver.live).toHaveLength(0)
        await user.click(screen.getByRole('button', { name: 'Load more files' }))
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('watches no row while a page is on its way', async () => {
        await render({ data: { hasNextPage: true, isFetchingNextPage: true } })
        expect(FakeIntersectionObserver.live).toHaveLength(0)
      })

      it('watches the last row that is shown, not one a move is hiding', async () => {
        await render({ data: { hasNextPage: true }, actions: { movingKeys: new Set(['doc:d3']) }, visibleItems: [FOLDER, D1, D2] })
        expect(FakeIntersectionObserver.live[0].observed).toEqual([row('d2')])
      })
    })
  })

  describe('a long list', () => {
    const MANY: ExplorerItem[] = Array.from({ length: 250 }, (_, i) => toFileItem(makeDoc({ id: `m${i}`, title: `m${i}.pdf` })))

    it('is windowed over 200 items, with the sentinel only once the last row is painted', async () => {
      mockViewport()
      await render({ data: { hasNextPage: true } }, MANY)
      const painted = dataRows()
      expect(painted.length).toBeGreaterThan(0)
      expect(painted.length).toBeLessThan(60)
      // The last row is far below the window: nothing is watched, nothing loads.
      expect(screen.queryByTestId('explorer-row-m249')).not.toBeInTheDocument()
      expect(FakeIntersectionObserver.live).toHaveLength(0)

      act(() => {
        scroller().scrollTop = 250 * 42
        fireEvent.scroll(scroller())
      })
      expect(screen.getByTestId('explorer-row-m249')).toBeInTheDocument()
      expect(FakeIntersectionObserver.live[FakeIntersectionObserver.live.length - 1]?.observed).toEqual([screen.getByTestId('explorer-row-m249')])
    })

    it('registers a scroller that centres an index that is not painted', async () => {
      mockViewport()
      const { value, unmount } = await render({}, MANY)
      const calls = vi.mocked(value.registerScroller).mock.calls
      const register = calls[calls.length - 1][0]
      expect(register).toEqual(expect.any(Function))
      register!(100)
      // the header (36) + the rows above (100 x 42), less half the 420px view
      expect(scroller().scrollTop).toBe(36 + 100 * 42 - 210)
      unmount()
      const after = vi.mocked(value.registerScroller).mock.calls
      expect(after[after.length - 1][0]).toBeNull()
    })
  })

  // (200 rows or tiles with their menus and drag handles take a while to mount in jsdom.)
  describe('keyboard focus where the list becomes windowed (or stops being)', { timeout: 30_000 }, () => {
    // 201 items window the table (its rows are swapped for the window's), and that must not drop a
    // focused row to the body: the page hands focus back to the active row.
    const ALL: ExplorerItem[] = Array.from({ length: 205 }, (_, i) => toFileItem(makeDoc({ id: `m${i}`, title: `m${i}.pdf` })))
    let resize: (n: number) => void
    function Host() {
      const [n, setN] = useState(200)
      resize = setN
      const items = useMemo(() => ALL.slice(0, n), [n])
      return (
        <>
          <input aria-label="elsewhere" />
          <FileDetailsList items={items} />
        </>
      )
    }
    // The fake `focusItem` does what the provider's does: the row if it is painted, else the next
    // frame's (the table draws no rows at all in the render that turns windowing on).
    const focusItem = () =>
      vi.fn((key: string) => {
        const find = () => document.querySelector<HTMLElement>(`[data-explorer-key="${key}"]`)
        const row = find()
        if (row) row.focus()
        else requestAnimationFrame(() => find()?.focus())
      })
    const mountHost = (activeKey: string | null = 'doc:m3') => {
      mockViewport()
      return renderWithExplorer(<Host />, { value: { selection: { activeKey }, focusItem: focusItem() } })
    }
    const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-explorer-key="doc:${id}"]`)!

    it('windows from the 201st item (the premise of these tests)', async () => {
      await mountHost()
      expect(dataRows()).toHaveLength(200)
      act(() => resize(201))
      expect(dataRows().length).toBeLessThan(60)
    })

    it('(the premise) swaps the focused row for another element, so focus falls to the body unless it is handed back', async () => {
      mockViewport()
      await renderWithExplorer(<Host />, { value: { selection: { activeKey: 'doc:m3' } } })
      const before = rowOf('m3')
      act(() => before.focus())
      act(() => resize(201))
      expect(before.isConnected).toBe(false)
      expect(document.activeElement).toBe(document.body)
    })

    it('gives focus back to the active row when the list becomes windowed under it', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      expect(rowOf('m3')).toHaveFocus()
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(value.focusItem).toHaveBeenCalledWith('doc:m3', { scroll: false })
      await waitFor(() => expect(rowOf('m3')).toHaveFocus())
    })

    it('has nothing to give back when the list stops being windowed: the table keeps the rows it has', async () => {
      const { value } = await mountHost()
      act(() => resize(201))
      act(() => rowOf('m3').focus())
      const row = rowOf('m3')
      act(() => resize(200))
      expect(rowOf('m3')).toBe(row)
      expect(row).toHaveFocus()
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('leaves focus alone when it was somewhere else', async () => {
      const { value, user } = await mountHost()
      await user.click(screen.getByLabelText('elsewhere'))
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
      expect(screen.getByLabelText('elsewhere')).toHaveFocus()
    })

    it('leaves focus alone when it moved out of the list and then fell to the body, as it does when that field goes away', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => screen.getByLabelText('elsewhere').focus())
      act(() => screen.getByLabelText('elsewhere').blur())
      expect(document.activeElement).toBe(document.body)
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('keeps its claim to the focus through the blur Chrome fires as it removes the focused element (that blur has nowhere to go)', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => {
        fireEvent.blur(rowOf('m3'))
      })
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledWith('doc:m3', { scroll: false })
    })

    it('acts only when the list becomes windowed: a new active item, with focus on the body, is left alone', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => rowOf('m3').blur())
      expect(document.activeElement).toBe(document.body)
      value.selection.activeKey = 'doc:m4'
      act(() => resize(160))
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    // A frame goes by (the judging of a blur that had nowhere to go waits for one).
    const frame = () =>
      act(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      })

    it('lets go of the focus when it falls to the body while its element is still there (a click on the page background), however much later the list changes', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => rowOf('m3').blur())
      expect(document.activeElement).toBe(document.body)
      await frame()
      act(() => resize(201))
      expect(document.activeElement).toBe(document.body)
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('keeps the focus when its element is removed in the same breath as the blur (Chrome fires the blur as it removes it), after the frame as well', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => {
        fireEvent.blur(rowOf('m3'))
        resize(201)
      })
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(value.focusItem).toHaveBeenCalledWith('doc:m3', { scroll: false })
      await frame()
      expect(value.focusItem).toHaveBeenCalledTimes(1)
    })

    it('keeps the focus when it comes back before the frame that would judge the blur', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => rowOf('m3').blur())
      act(() => rowOf('m3').focus())
      await frame()
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledWith('doc:m3', { scroll: false })
    })

    it('judges nothing once the list is gone', async () => {
      const cancel = vi.spyOn(window, 'cancelAnimationFrame')
      const { unmount } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => rowOf('m3').blur())
      cancel.mockClear()
      unmount()
      expect(cancel).toHaveBeenCalledTimes(1)
    })

    it('does not insist: when handing focus back does not take, a later change leaves it alone', async () => {
      mockViewport()
      const { value } = await renderWithExplorer(<Host />, { value: { selection: { activeKey: 'doc:m3' }, focusItem: vi.fn() } })
      act(() => rowOf('m3').focus())
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(document.body)
      act(() => resize(200))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
    })

    it('leaves focus alone when it was nowhere (the body)', async () => {
      const { value } = await mountHost()
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('does nothing when the list grows or shrinks without crossing the threshold', async () => {
      const { value } = await mountHost()
      act(() => rowOf('m3').focus())
      act(() => resize(150))
      act(() => resize(199))
      expect(value.focusItem).not.toHaveBeenCalled()
      expect(rowOf('m3')).toHaveFocus()
    })

    it('has nothing to restore when no item is active', async () => {
      const { value } = await mountHost(null)
      act(() => rowOf('m0').focus())
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
    })
  })

  describe('in Arabic', () => {
    it('reads the column headers and the folder type in Arabic', async () => {
      await render({}, ITEMS, { lang: 'ar' })
      expect(screen.getByRole('columnheader', { name: 'الاسم' })).toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'الحالة' })).toBeInTheDocument()
      expect(within(cell('f1', 'type')).getByText('مجلد')).toBeInTheDocument()
    })
  })

  describe('accessibility', () => {
    it('has no axe violations in light, dark and RTL', async () => {
      await axeInModes(async (mode) => {
        const r = await render({ selection: { selected: new Set(['doc:d2']), activeKey: 'doc:d2' }, data: { hasNextPage: true } }, ITEMS, { mode })
        return { container: r.container, unmount: r.unmount }
      })
    })

    it('has no axe violations while it loads', async () => {
      await axeInModes(async (mode) => {
        const r = await render({ data: { isLoading: true } }, [], { mode })
        return { container: r.container, unmount: r.unmount }
      })
    })
  })
})

// ── with the real provider ──

describe('FileDetailsList under the real provider', () => {
  const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/', document_count: 3 })
  const SUB = makeFolder({ id: 'f1', name: 'Drafts' })
  const page = (ids: string[], next = '') => ({
    documents: ids.map((id) => makeDoc({ id })),
    pagination: { next_page_token: next },
  })

  beforeEach(() => {
    for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), uploader.useUpload]) fn.mockReset()
    workspacesApi.getWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Acme', document_count: 3, member_count: 1, created_at: '2026-01-01T00:00:00Z' })
    workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT, SUB]))
    workspacesApi.getFolder.mockImplementation(async (id: string) => (id === 'f1' ? SUB : ROOT))
    uploader.useUpload.mockReturnValue({ uploadFiles: vi.fn() })
    documentsApi.getDocuments.mockResolvedValue(page(['d1', 'd2']))
  })

  let ex: ExplorerContextValue
  /** What the page gives the list: the provider's `visibleItems`. Keeps the context for the test to drive. */
  function Region() {
    const value = useExplorer()
    useLayoutEffect(() => {
      ex = value
    })
    // The page's list region: where `focusItem` looks for a row.
    return (
      <div ref={value.listRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
        <FileDetailsList items={value.visibleItems} />
      </div>
    )
  }

  async function mount() {
    const view = await renderExplorerPage(<Region />)
    // The windowing cases mount 200 rows: under a loaded machine that outlasts the default 1 s wait.
    await screen.findByTestId('explorer-row-d1', undefined, { timeout: 30_000 })
    return view
  }

  it('lists the folders, then the files, from the data', async () => {
    await mount()
    expect(dataRows().map((r) => r.getAttribute('data-explorer-key'))).toEqual(['folder:f1', 'doc:d1', 'doc:d2'])
  })

  it('selects with the real selection: a click, a Shift click for the range, a Ctrl click to toggle', async () => {
    documentsApi.getDocuments.mockResolvedValue(page(['d1', 'd2', 'd3']))
    const { user } = await mount()
    await screen.findByTestId('explorer-row-d3')
    const selected = () => dataRows().filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.getAttribute('data-explorer-key'))

    await user.click(row('d1'))
    expect(selected()).toEqual(['doc:d1'])
    await user.keyboard('{Shift>}')
    await user.click(row('d3'))
    await user.keyboard('{/Shift}')
    expect(selected()).toEqual(['doc:d1', 'doc:d2', 'doc:d3'])
    await user.keyboard('{Control>}')
    await user.click(row('d2'))
    await user.keyboard('{/Control}')
    expect(selected()).toEqual(['doc:d1', 'doc:d3'])
  })

  it('keeps its cells mounted through a selection change: the columns are memoised and the cells are module-level', async () => {
    const { user } = await mount()
    const name = within(cell('d1', 'name')).getByText('d1.pdf')
    expect(name).not.toHaveClass('font-medium')
    await user.click(row('d1'))
    // The same node, now in the selected weight: nothing was unmounted and mounted again.
    expect(within(cell('d1', 'name')).getByText('d1.pdf')).toBe(name)
    expect(name).toHaveClass('font-medium')
  })

  it('opens a folder on double click: the address follows', async () => {
    const { user, router } = await mount()
    await user.dblClick(row('f1'))
    await waitFor(() => expect((router.state.location.search as { folder?: string }).folder).toBe('f1'))
  })

  it('opens Quick look from the context menu: the address gets the document', async () => {
    const { user, router } = await mount()
    fireEvent.contextMenu(row('d2'))
    await user.click(await screen.findByTestId('document-context-action-quick-look'))
    await waitFor(() => expect((router.state.location.search as { doc?: string }).doc).toBe('d2'))
  })

  it('loads the next page when the last row nears the end, once, and the sentinel leaves with the last page', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockResolvedValueOnce(page(['d3']))
    await mount()
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(1)
    // The sentinel is the last row of what is listed, against the table's scroll box.
    const [observer] = FakeIntersectionObserver.live
    expect(observer.observed).toEqual([row('d2')])
    expect(observer.options?.root).toBe(scroller())

    observer.fire(false)
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(1)
    observer.fire(true)
    await screen.findByTestId('explorer-row-d3')
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
    expect(documentsApi.getDocuments.mock.calls[1][1]).toMatchObject({ 'pagination.page_token': 'p2' })
    // No page is left: nothing is watched, and there is no footer.
    expect(FakeIntersectionObserver.live).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
  })

  it('moves the sentinel to the new last row when a page leaves more behind it', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockResolvedValueOnce(page(['d3'], 'p3'))
    await mount()
    FakeIntersectionObserver.live[0].fire(true)
    await screen.findByTestId('explorer-row-d3')
    await waitFor(() => expect(FakeIntersectionObserver.live.map((o) => o.observed[0])).toEqual([row('d3')]))
  })

  it('does not retry a failed page by itself: the observer stays down, the button retries', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockRejectedValue(new Error('boom'))
    const { user } = await mount()
    // A real observer reports a row that is already in range the moment it starts watching it.
    FakeIntersectionObserver.autoIntersect = true
    FakeIntersectionObserver.live[0].fire(true)
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2))
    // The error settles; if the sentinel came back armed, every report would fetch the page again.
    await waitFor(() => expect(FakeIntersectionObserver.live).toHaveLength(0))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
    expect(FakeIntersectionObserver.live).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Load more files' }))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(3))
  })

  it('keeps the focused row when a refetch brings new item objects with the same keys', async () => {
    await mount()
    act(() => row('d1').focus())
    expect(row('d1')).toHaveFocus()
    const before = row('d1')

    // Same documents, new objects, and a visible change to tell the new list has arrived.
    documentsApi.getDocuments.mockResolvedValue({
      documents: [makeDoc({ id: 'd1' }), makeDoc({ id: 'd2', total_size_bytes: 4096 })],
      pagination: { next_page_token: '' },
    })
    act(() => ex.data.refetch())
    await waitFor(() => expect(cell('d2', 'size')).toHaveTextContent(formatFileSize(4096)))
    expect(row('d1')).toBe(before)
    expect(document.activeElement).toBe(before)
  })

  it('keeps keyboard focus on the active row when a page takes the list past the window threshold', async () => {
    mockViewport()
    // The folder and 199 files make 200 items; the next page's file makes 201, and the table is windowed.
    const ids = Array.from({ length: 199 }, (_, i) => `d${i + 1}`)
    documentsApi.getDocuments.mockResolvedValueOnce(page(ids, 'p2')).mockResolvedValueOnce(page(['x1']))
    await mount()
    expect(dataRows()).toHaveLength(200)
    act(() => row('d3').focus())
    await waitFor(() => expect(ex.selection.activeKey).toBe('doc:d3'), { timeout: 30_000 })

    act(() => FakeIntersectionObserver.live[0].fire(true))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2), { timeout: 30_000 })
    await waitFor(() => expect(dataRows().length).toBeLessThan(100), { timeout: 30_000 })
    await waitFor(() => expect(row('d3')).toHaveFocus(), { timeout: 30_000 })
    // 200 rows with their menus and drag handles take a while in jsdom.
  }, 60_000)

  it('does not scroll the view back to the active row, or pull focus into the list, when the window has left it', async () => {
    mockViewport()
    const ids = Array.from({ length: 199 }, (_, i) => `d${i + 1}`)
    documentsApi.getDocuments.mockResolvedValueOnce(page(ids, 'p2')).mockResolvedValueOnce(page(['x1']))
    await mount()
    // The active row is far below the rows the window will paint at the top of the list.
    act(() => row('d150').focus())
    await waitFor(() => expect(ex.selection.activeKey).toBe('doc:d150'), { timeout: 30_000 })

    act(() => FakeIntersectionObserver.live[0].fire(true))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2), { timeout: 30_000 })
    await waitFor(() => expect(dataRows().length).toBeLessThan(100), { timeout: 30_000 })
    // The provider's frame (it focuses the row if the list painted it) has gone by.
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    expect(scroller().scrollTop).toBe(0)
    expect(screen.queryByTestId('explorer-row-d150')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(document.body)
  }, 60_000)

  it('"Load more files" fetches the next page by hand', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockResolvedValueOnce(page(['d3']))
    const { user } = await mount()
    await user.click(await screen.findByRole('button', { name: 'Load more files' }))
    await screen.findByTestId('explorer-row-d3')
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
  })
})
