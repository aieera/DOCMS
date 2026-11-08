import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { isolate } from '@/lib/bidi'
import { formatFileSize as formatBytes } from '@/lib/formatters'
import { FakeIntersectionObserver } from '@/test/fakeIntersectionObserver'
import arCommon from '../../../../public/locales/ar/common.json'

import { FileTiles } from '../FileTiles'
import { axeInModes, makeDoc, makeFolder, renderExplorerPage, renderWithExplorer, type DeepPartial } from './harness'
import { useExplorer, type ExplorerContextValue } from '../ExplorerProvider'

// The BB-305 capability is off in the catalogue; a test turns it on. `can` and `Capable` are
// replaced together: `Capable` calls the module's own `can`, which a spy on the export alone does
// not reach.
const capability = vi.hoisted(() => ({ rowSuggestionFlag: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'files.rowSuggestionFlag' ? capability.rowSuggestionFlag : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

// The last block runs the tiles under the real provider and data hook, with the API modules mocked.
const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({ getWorkspace: vi.fn(), getFolders: vi.fn(), getFolder: vi.fn() }))
const uploader = vi.hoisted(() => ({ useUpload: vi.fn() }))
vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))

// dnd-kit decides `isOver` and `isDragging` from pointer geometry, which jsdom does not have. The
// mocks keep everything else real and record how the tiles register.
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

// jsdom has no layout, so the real virtualiser would paint no row. This one reports the rows a test
// names, records how it was built, and is ONE object for good (as the real one is): a scroller
// registered against it stays valid. Disabled, it reports nothing, as the real one does.
const virtual = vi.hoisted(() => ({
  rows: [] as number[],
  range: null as { startIndex: number; endIndex: number } | null,
  options: null as null | {
    count: number
    enabled?: boolean
    overscan?: number
    paddingStart?: number
    paddingEnd?: number
    estimateSize: (index: number) => number
  },
  scrollToIndex: vi.fn(),
}))
vi.mock('@tanstack/react-virtual', () => {
  const on = () => virtual.options?.enabled === true
  const instance = {
    getVirtualItems: () =>
      on()
        ? virtual.rows
            .filter((index) => index < virtual.options!.count)
            .map((index) => ({ index, key: index, start: 16 + index * 148, end: 16 + (index + 1) * 148, size: 148 }))
        : [],
    getTotalSize: () => (on() ? 16 + virtual.options!.count * 148 + 4 : 0),
    get range() {
      return on() ? virtual.range : null
    },
    scrollToIndex: (...args: unknown[]) => virtual.scrollToIndex(...args),
  }
  return {
    useVirtualizer: (options: NonNullable<typeof virtual.options>) => {
      virtual.options = options
      return instance
    },
  }
})

// jsdom's ResizeObserver is a no-op. This one can report a width when it starts to watch (a real one
// does) and again later.
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  static initialWidth = 0
  static get live(): FakeResizeObserver[] {
    return FakeResizeObserver.instances.filter((o) => !o.disconnected)
  }
  observed: Element[] = []
  disconnected = false
  constructor(private callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this)
  }
  observe = (el: Element) => {
    this.observed.push(el)
    if (FakeResizeObserver.initialWidth > 0) this.fire(FakeResizeObserver.initialWidth)
  }
  unobserve = vi.fn()
  disconnect = () => {
    this.disconnected = true
  }
  fire(width: number) {
    this.callback([{ target: this.observed[0], contentRect: { width, height: 400 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
}

beforeEach(() => {
  FakeIntersectionObserver.install()
  FakeResizeObserver.instances = []
  FakeResizeObserver.initialWidth = 0
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  // jsdom loads no CSS: the tiles' box is a scroller by its class, so say so.
  const style = document.createElement('style')
  style.id = 'test-scroll-css'
  style.textContent = '.overflow-y-auto { overflow-y: auto }'
  document.head.appendChild(style)
})

afterEach(() => {
  FakeIntersectionObserver.uninstall()
  document.getElementById('test-scroll-css')?.remove()
  capability.rowSuggestionFlag = false
  dnd.over = false
  dnd.dragging = new Set()
  dnd.droppables = []
  dnd.draggables = []
  virtual.rows = []
  virtual.range = null
  virtual.options = null
  virtual.scrollToIndex.mockClear()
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

const files = (n: number): ExplorerItem[] => Array.from({ length: n }, (_, i) => toFileItem(makeDoc({ id: `m${i}`, title: `m${i}.pdf` })))

const render = (over: DeepPartial<ExplorerContextValue> = {}, items: ExplorerItem[] = ITEMS, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<FileTiles items={items} />, { ...opts, value: { ...over, data: { items, ...over.data } } })

/** The tile of an item, by its key (`doc:d1`, `folder:f1`). */
const tile = (key: string) => document.querySelector<HTMLElement>(`[data-explorer-key="${key}"]`)!
/** The tiles in the DOM, in order. */
const tiles = () => screen.queryAllByRole('option')
const keys = () => tiles().map((o) => o.getAttribute('data-explorer-key'))
/** A tile's visual checkbox. */
const box = (key: string) => tile(key).querySelector<HTMLElement>('[data-item-control]')!
/** The box that scrolls. */
const scroller = () => screen.getByTestId('file-tiles')

describe('FileTiles', () => {
  describe('the listbox', () => {
    it('is a multiselectable listbox named Files, with a tile per item in the order given (folders first)', async () => {
      await render()
      const list = screen.getByRole('listbox', { name: 'Files' })
      expect(list).toHaveAttribute('aria-multiselectable', 'true')
      expect(keys()).toEqual(['folder:f1', 'doc:d1', 'doc:d2', 'doc:d3'])
      expect(within(list).getAllByRole('option')).toHaveLength(4)
    })

    it('is an auto-fill grid of 148px minimums with a 12px gap and 16px padding, in a box that scrolls', async () => {
      await render()
      // content-start: the tiles keep their own height, whatever the box is (they would stretch to fill it).
      expect(screen.getByRole('listbox')).toHaveClass('grid', 'grid-cols-[repeat(auto-fill,minmax(148px,1fr))]', 'content-start', 'gap-3', 'p-4')
      expect(scroller()).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto')
    })

    it('marks the selected tiles with aria-selected', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(tile('doc:d2')).toHaveAttribute('aria-selected', 'true')
      expect(tile('doc:d1')).toHaveAttribute('aria-selected', 'false')
      expect(tile('folder:f1')).toHaveAttribute('aria-selected', 'false')
    })

    it('leaves out the items a move is hiding', async () => {
      // The provider's `visibleItems` is data.items minus the moving keys; the tiles do not draw them either way.
      await render({ actions: { movingKeys: new Set(['doc:d2']) }, visibleItems: [FOLDER, D1, D3] })
      expect(keys()).toEqual(['folder:f1', 'doc:d1', 'doc:d3'])
    })

    it('draws no listbox for an empty folder (an empty listbox fails axe); the page draws the empty state', async () => {
      await render({}, [])
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('option')).not.toBeInTheDocument()
    })
  })

  describe('loading', () => {
    it('shows 8 skeleton tiles, and no items, while the list loads', async () => {
      await render({ data: { isLoading: true } })
      const skeletons = document.querySelectorAll('.h-\\[136px\\]')
      expect(skeletons).toHaveLength(8)
      skeletons.forEach((s) => expect(s).toHaveClass('rounded-[10px]'))
      expect(tiles()).toHaveLength(0)
    })

    it('keeps the skeletons out of the listbox, which waits empty and busy (axe: a listbox holds options only)', async () => {
      await render({ data: { isLoading: true } })
      const list = screen.getByRole('listbox', { name: 'Files' })
      expect(list).toHaveAttribute('aria-busy', 'true')
      expect(list.childElementCount).toBe(0)
      const [first] = Array.from(document.querySelectorAll('.h-\\[136px\\]'))
      expect(list.contains(first)).toBe(false)
      expect(first.closest('[aria-hidden="true"]')).not.toBeNull()
    })

    it('is not busy once the items are in', async () => {
      await render()
      expect(screen.getByRole('listbox')).not.toHaveAttribute('aria-busy')
    })
  })

  describe('a tile', () => {
    it('names a file by its title and a folder by its name, each isolated for bidi and cut with a title', async () => {
      await render()
      const name = within(tile('doc:d1')).getByText('d1.pdf')
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveAttribute('title', isolate('d1.pdf'))
      expect(name).toHaveClass('truncate', 'text-sm')
      expect(within(tile('folder:f1')).getByText('Drafts')).toHaveAttribute('dir', 'auto')
    })

    it('gives the name a medium weight only while the item is selected', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(within(tile('doc:d2')).getByText('d2.pdf')).toHaveClass('font-medium')
      expect(within(tile('doc:d1')).getByText('d1.pdf')).not.toHaveClass('font-medium')
    })

    it('reads the extension in capitals and the size from the item: "PDF · 1.0 KB", the extension left to right', async () => {
      await render()
      const meta = within(tile('doc:d1')).getByText(/KB/)
      expect(meta).toHaveTextContent(`PDF · ${formatFileSize(1024)}`)
      expect(meta).toHaveAttribute('dir', 'auto')
      expect(meta).toHaveClass('text-xs', 'text-muted-foreground')
      expect(within(meta).getByText('PDF')).toHaveAttribute('dir', 'ltr')
      // The size arrives as a string on the wire.
      expect(tile('doc:d2')).toHaveTextContent(`PDF · ${formatFileSize(2048)}`)
    })

    it('reads a file with no extension as its size alone', async () => {
      await render({}, [toFileItem(makeDoc({ id: 'n1', title: 'Meeting notes' }))])
      expect(tile('doc:n1')).toHaveTextContent(formatFileSize(1024))
      expect(tile('doc:n1')).not.toHaveTextContent('·')
    })

    it('reads a folder as its item count (strings on the wire)', async () => {
      await render()
      expect(within(tile('folder:f1')).getByText('3 items')).toHaveAttribute('dir', 'auto')
      expect(tile('folder:f1')).not.toHaveTextContent('·')
    })

    it('is a 52px file type tile above the name: the file kind from the mime type, a folder for a folder', async () => {
      await render()
      const icon = within(tile('doc:d1')).getByTestId('file-type-tile')
      expect(icon).toHaveClass('h-[52px]', 'w-[52px]')
      expect(icon).toHaveAttribute('aria-hidden', 'true')
      expect(within(tile('folder:f1')).getByTestId('file-type-tile')).toHaveClass('h-[52px]')
    })

    it('is a centred column with the canvas padding and border, a hover tint, and the selection tint with a border', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(tile('doc:d1')).toHaveClass(
        'relative', 'flex', 'flex-col', 'items-center', 'gap-2', 'rounded-[10px]', 'border', 'border-transparent', 'px-2.5', 'pt-[18px]', 'pb-3', 'hover:bg-muted/60',
      )
      expect(tile('doc:d1')).not.toHaveClass('bg-selected')
      expect(tile('doc:d2')).toHaveClass('bg-selected', 'border-foreground/[0.22]')
      expect(tile('doc:d2')).not.toHaveClass('hover:bg-muted/60')
    })

    it('marks a file with a pending tag suggestion only where the capability is on', async () => {
      const pending = toFileItem(makeDoc({ id: 'p1', pending_tag_suggestion_count: 2 }))
      const { unmount } = await render({}, [pending])
      expect(screen.queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
      unmount()

      capability.rowSuggestionFlag = true
      await render({}, [pending, D1])
      expect(within(tile('doc:p1')).getByText('AI tag suggestion waiting')).toHaveClass('sr-only')
      expect(within(tile('doc:d1')).queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
    })

    it('does not mark a file whose suggestion count is 0 or missing, even with the capability on', async () => {
      capability.rowSuggestionFlag = true
      await render({}, [toFileItem(makeDoc({ id: 'z1', pending_tag_suggestion_count: 0 })), D1])
      expect(screen.queryByText('AI tag suggestion waiting')).not.toBeInTheDocument()
    })
  })

  describe('the checkbox', () => {
    it('is visual only: aria-hidden, in the corner at the start, with nothing focusable inside any tile', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      for (const option of tiles()) {
        expect(option.querySelectorAll('button, input, a[href], [tabindex]:not([tabindex="-1"])')).toHaveLength(0)
        const check = option.querySelector('[data-item-control]')!
        expect(check).toHaveAttribute('aria-hidden', 'true')
        expect(check).toHaveClass('absolute', 'top-2', 'start-2')
      }
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })

    it('is hidden until the tile is hovered, selected or any item is selected', async () => {
      const { unmount } = await render()
      // Hover, and keyboard focus on the tile (the checkbox itself cannot take it), bring it back.
      expect(box('doc:d1')).toHaveClass('opacity-0', 'group-hover/tile:opacity-100', 'group-focus-visible/tile:opacity-100')
      expect(box('doc:d1')).not.toHaveClass('opacity-100')
      unmount()

      await render({ selection: { selected: new Set(['doc:d2']) } })
      // One tile is selected: every checkbox shows, so a click anywhere can add to the selection.
      expect(box('doc:d2')).toHaveClass('opacity-100')
      expect(box('doc:d1')).toHaveClass('opacity-100')
      expect(box('doc:d1')).not.toHaveClass('opacity-0')
    })

    it('is ticked, in the primary colour, on a selected tile only', async () => {
      await render({ selection: { selected: new Set(['doc:d2']) } })
      expect(box('doc:d2')).toHaveClass('bg-primary', 'border-primary')
      expect(box('doc:d2').querySelector('svg')).not.toBeNull()
      expect(box('doc:d1')).not.toHaveClass('bg-primary')
      expect(box('doc:d1').querySelector('svg')).toBeNull()
    })

    it('toggles the item on a click (Shift: the range) and is not a tile click', async () => {
      const { user, value } = await render()
      await user.click(box('doc:d1'))
      expect(value.selection.toggle).toHaveBeenLastCalledWith('doc:d1', false)
      await user.keyboard('{Shift>}')
      await user.click(box('doc:d2'))
      await user.keyboard('{/Shift}')
      expect(value.selection.toggle).toHaveBeenLastCalledWith('doc:d2', true)
      expect(value.selection.toggle).toHaveBeenCalledTimes(2)
      expect(value.selection.click).not.toHaveBeenCalled()
    })

    it('toggles twice on a double click and opens nothing', async () => {
      const { user, value } = await render()
      await user.dblClick(box('doc:d1'))
      expect(value.selection.toggle).toHaveBeenCalledTimes(2)
      expect(value.openItem).not.toHaveBeenCalled()
      expect(value.selection.click).not.toHaveBeenCalled()
    })
  })

  describe('selecting and opening', () => {
    it('a plain click selects through selection.click, with the event', async () => {
      const { user, value } = await render()
      await user.click(tile('doc:d1'))
      expect(value.selection.click).toHaveBeenCalledTimes(1)
      expect(value.selection.click).toHaveBeenCalledWith('doc:d1', expect.objectContaining({ shiftKey: false, ctrlKey: false, metaKey: false }))
    })

    it('a Shift click and a Ctrl click pass their modifiers on', async () => {
      const { user, value } = await render()
      await user.keyboard('{Shift>}')
      await user.click(tile('doc:d2'))
      await user.keyboard('{/Shift}{Control>}')
      await user.click(tile('doc:d3'))
      await user.keyboard('{/Control}')
      expect(value.selection.click).toHaveBeenNthCalledWith(1, 'doc:d2', expect.objectContaining({ shiftKey: true }))
      expect(value.selection.click).toHaveBeenNthCalledWith(2, 'doc:d3', expect.objectContaining({ ctrlKey: true }))
    })

    it('a click on the name or the icon is a click on the tile', async () => {
      const { user, value } = await render()
      await user.click(within(tile('doc:d1')).getByText('d1.pdf'))
      await user.click(within(tile('doc:d2')).getByTestId('file-type-tile'))
      expect(value.selection.click).toHaveBeenCalledTimes(2)
      expect(value.selection.toggle).not.toHaveBeenCalled()
    })

    it('a double click on a folder opens that folder', async () => {
      const { user, value } = await render()
      await user.dblClick(tile('folder:f1'))
      expect(value.openItem).toHaveBeenCalledWith(FOLDER)
    })

    it('a double click on a file opens that file', async () => {
      const { user, value } = await render()
      await user.dblClick(tile('doc:d2'))
      expect(value.openItem).toHaveBeenCalledWith(D2)
    })

    it('a secondary click selects the tile alone unless it is selected already', async () => {
      const { value } = await render({ selection: { selected: new Set(['doc:d2']) } })
      fireEvent.contextMenu(tile('doc:d1'))
      expect(value.selection.selectOnly).toHaveBeenCalledWith('doc:d1')
      fireEvent.contextMenu(tile('doc:d2'))
      expect(value.selection.selectOnly).toHaveBeenCalledTimes(1)
    })
  })

  describe('focus', () => {
    it('keeps one tab stop: the active item, else the first tile', async () => {
      const { unmount } = await render({ selection: { activeKey: 'doc:d2' } })
      expect(tiles().map((o) => o.tabIndex)).toEqual([-1, -1, 0, -1])
      unmount()
      await render()
      expect(tiles().map((o) => o.tabIndex)).toEqual([0, -1, -1, -1])
    })

    it('falls back to the first tile when the active item is not listed', async () => {
      await render({ selection: { activeKey: 'doc:gone' } })
      expect(tiles().map((o) => o.tabIndex)).toEqual([0, -1, -1, -1])
    })

    it('makes the focused tile the active item', async () => {
      const { value } = await render()
      act(() => tile('doc:d3').focus())
      expect(value.selection.setActive).toHaveBeenCalledWith('doc:d3')
    })

    it('can take focus with a tab stop of -1 (the roving tabindex), which is what a closed menu hands focus back to', async () => {
      await render()
      act(() => tile('doc:d2').focus())
      expect(tile('doc:d2')).toHaveFocus()
    })

    it('draws a focus ring on keyboard focus only, inset so the scroll box does not cut it', async () => {
      await render()
      expect(tile('doc:d1')).toHaveClass('focus-visible:outline-none', 'focus-visible:ring-2', 'focus-visible:ring-inset', 'focus-visible:ring-ring')
    })
  })

  describe('drag and drop', () => {
    it('makes every tile a drag source carrying its key', async () => {
      await render()
      expect(new Set(dnd.draggables.map((d) => d.id))).toEqual(new Set(['folder:f1', 'doc:d1', 'doc:d2', 'doc:d3']))
      expect(dnd.draggables.find((d) => d.id === 'doc:d1')?.data).toMatchObject({ key: 'doc:d1', kind: 'doc', id: 'd1' })
    })

    it('makes only the folder tiles drop targets, for their own folder', async () => {
      await render()
      const live = dnd.droppables.filter((d) => !d.disabled)
      expect(live.length).toBeGreaterThan(0)
      expect(live.every((d) => (d.data as { folderId: string }).folderId === 'f1')).toBe(true)
      expect(dnd.droppables.some((d) => d.disabled)).toBe(true)
    })

    it('dims a tile that is being dragged', async () => {
      dnd.dragging = new Set(['doc:d2'])
      await render()
      expect(tile('doc:d2')).toHaveClass('opacity-40')
      expect(tile('doc:d1')).not.toHaveClass('opacity-40')
    })

    it('outlines a folder tile that would take the drop in the primary colour, and never a file', async () => {
      dnd.over = true
      await render({ dnd: { activeDrag: { items: [D1], label: 'd1.pdf', count: 1 } } })
      expect(tile('folder:f1')).toHaveClass('outline', 'outline-2', '-outline-offset-2', 'outline-primary')
      expect(tile('folder:f1')).not.toHaveClass('cursor-not-allowed')
      expect(tile('doc:d1')).not.toHaveClass('outline')
    })

    it('outlines a folder tile that would refuse the drop in the destructive colour', async () => {
      dnd.over = true
      await render({ dnd: { activeDrag: { items: [FOLDER], label: 'Drafts', count: 1 } } })
      expect(tile('folder:f1')).toHaveClass('outline', 'outline-destructive', 'cursor-not-allowed')
      expect(tile('folder:f1')).not.toHaveClass('outline-primary')
    })

    it('draws no outline while nothing hovers a tile', async () => {
      await render({ dnd: { activeDrag: { items: [D1], label: 'd1.pdf', count: 1 } } })
      expect(tile('folder:f1')).not.toHaveClass('outline')
    })
  })

  describe('columns', () => {
    it('reports the number of columns that fit: (width - 32 + 12) / (148 + 12), at least 1', async () => {
      FakeResizeObserver.initialWidth = 700
      const { value } = await render()
      expect(value.view.setColumns).toHaveBeenLastCalledWith(4)

      const [observer] = FakeResizeObserver.live
      expect(observer.observed).toEqual([scroller()])
      observer.fire(160 + 20) // exactly one column's worth plus the padding
      expect(value.view.setColumns).toHaveBeenLastCalledWith(1)
      observer.fire(32 + 148 * 3 + 12 * 2) // three tiles and their gaps fit to the pixel
      expect(value.view.setColumns).toHaveBeenLastCalledWith(3)
      observer.fire(32 + 148 * 3 + 12 * 2 - 1) // one pixel short
      expect(value.view.setColumns).toHaveBeenLastCalledWith(2)
      observer.fire(40)
      expect(value.view.setColumns).toHaveBeenLastCalledWith(1)
      observer.fire(1440) // (1440 - 20) / 160 = 8.875
      expect(value.view.setColumns).toHaveBeenLastCalledWith(8)
    })

    it('measures the box once before it paints, so the first frame already has its columns', async () => {
      vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(700)
      const { value } = await render()
      expect(value.view.setColumns).toHaveBeenCalledWith(4)
    })

    it('ignores a width of zero (a box that is hidden has no columns to report)', async () => {
      const { value } = await render()
      FakeResizeObserver.live[0].fire(0)
      expect(value.view.setColumns).not.toHaveBeenCalled()
    })

    it('stops watching when the tiles go away', async () => {
      const { unmount } = await render()
      expect(FakeResizeObserver.live).toHaveLength(1)
      unmount()
      expect(FakeResizeObserver.live).toHaveLength(0)
    })

    it('watches one box for good, whatever the items do', async () => {
      const { value } = await render()
      expect(FakeResizeObserver.instances).toHaveLength(1)
      expect(value.view.setColumns).not.toHaveBeenCalled()
    })
  })

  describe('loading more', () => {
    it('has no footer and watches nothing when every page is loaded', async () => {
      await render()
      expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
      expect(screen.queryByText('Loading more…')).not.toBeInTheDocument()
      expect(FakeIntersectionObserver.live).toHaveLength(0)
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

    describe('the sentinel and the footer sit after the listbox, inside the box that scrolls', () => {
      it('puts the footer after the listbox, and neither it nor the sentinel inside it (axe: a listbox holds options only)', async () => {
        await render({ data: { hasNextPage: true } })
        const list = screen.getByRole('listbox')
        const footer = screen.getByRole('button', { name: 'Load more files' })
        const [observer] = FakeIntersectionObserver.live
        const [sentinel] = observer.observed
        for (const el of [footer, sentinel]) {
          expect(list.contains(el)).toBe(false)
          expect(scroller().contains(el)).toBe(true)
          expect(list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        }
        expect(list.children).toHaveLength(4)
        expect(Array.from(list.children).every((c) => c.getAttribute('role') === 'option')).toBe(true)
      })

      it('watches an element after the last tile against the box that scrolls, not a tile', async () => {
        await render({ data: { hasNextPage: true } })
        expect(FakeIntersectionObserver.live).toHaveLength(1)
        const [observer] = FakeIntersectionObserver.live
        expect(observer.options?.root).toBe(scroller())
        expect(tiles().some((o) => observer.observed.includes(o))).toBe(false)
        expect(observer.observed[0]).toHaveAttribute('aria-hidden', 'true')
      })

      it('looks 20 tiles ahead: 20 / columns rows of 148px', async () => {
        const { unmount } = await render({ data: { hasNextPage: true } })
        expect(FakeIntersectionObserver.live[0].options?.rootMargin).toBe(`0px 0px ${20 * 148}px 0px`)
        unmount()
        await render({ data: { hasNextPage: true }, view: { columns: 4 } })
        expect(FakeIntersectionObserver.live[0].options?.rootMargin).toBe(`0px 0px ${5 * 148}px 0px`)
      })

      it('loads the next page once when the sentinel comes into range, and nothing when it is out of range', async () => {
        const { value } = await render({ data: { hasNextPage: true } })
        FakeIntersectionObserver.live[0].fire(false)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
        FakeIntersectionObserver.live[0].fire(true)
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('watches the footer button for nothing: a footer that is not intersecting loads nothing', async () => {
        await render({ data: { hasNextPage: true } })
        const footer = screen.getByRole('button', { name: 'Load more files' }).parentElement!
        for (const observer of FakeIntersectionObserver.instances) {
          expect(observer.observed.some((el) => footer.contains(el) || el.contains(footer))).toBe(false)
        }
      })

      it('is not watched once the list has an error: a failed page is retried by hand, not in a loop', async () => {
        const { user, value } = await render({ data: { hasNextPage: true, error: new Error('x') } })
        expect(FakeIntersectionObserver.live).toHaveLength(0)
        await user.click(screen.getByRole('button', { name: 'Load more files' }))
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('is not watched while a page is on its way', async () => {
        await render({ data: { hasNextPage: true, isFetchingNextPage: true } })
        expect(FakeIntersectionObserver.live).toHaveLength(0)
      })

      it('is still there, with the footer, when the items shown are none (a page the permissions emptied)', async () => {
        const { value } = await render({ data: { hasNextPage: true } }, [])
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Load more files' })).toBeInTheDocument()
        FakeIntersectionObserver.live[0].fire(true)
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })
    })
  })

  describe('a long list', () => {
    const MANY = files(250)
    const at = (columns: number) => ({ view: { columns } })

    it('is windowed over 200 items: the virtualiser is asked for rows of 148px, 3 more each way, over ceil(n / columns) rows', async () => {
      virtual.rows = [0, 1, 2, 3]
      await render(at(4), MANY)
      expect(virtual.options).toMatchObject({ enabled: true, count: 63, overscan: 3 })
      expect(virtual.options?.estimateSize(0)).toBe(148)
    })

    it('keeps the grid\'s 16px of padding above the first row and below the last (its 12px gap is part of the row)', async () => {
      virtual.rows = [0]
      await render(at(4), MANY)
      expect(virtual.options).toMatchObject({ paddingStart: 16, paddingEnd: 4 })
    })

    it('paints only the rows it reports: 4 rows of 4 tiles', async () => {
      virtual.rows = [0, 1, 2, 3]
      await render(at(4), MANY)
      expect(tiles()).toHaveLength(16)
      expect(tiles().length).toBeLessThan(30)
      expect(keys()[0]).toBe('doc:m0')
      expect(keys()[15]).toBe('doc:m15')
    })

    it('puts each painted row in its own grid of `columns` tiles, positioned by the virtualiser, inside a listbox as tall as the whole list', async () => {
      virtual.rows = [2, 3]
      await render(at(3), MANY)
      const list = screen.getByRole('listbox', { name: 'Files' })
      expect(list).toHaveAttribute('aria-multiselectable', 'true')
      expect(list).toHaveStyle({ height: `${16 + 84 * 148 + 4}px` })
      const rows = Array.from(list.children) as HTMLElement[]
      expect(rows).toHaveLength(2)
      expect(rows[0]).toHaveStyle({ transform: `translateY(${16 + 2 * 148}px)`, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' })
      expect(rows[0]).toHaveClass('absolute', 'grid', 'gap-3', 'content-start')
      expect(within(rows[0]).getAllByRole('option').map((o) => o.getAttribute('data-explorer-key'))).toEqual(['doc:m6', 'doc:m7', 'doc:m8'])
      expect(within(rows[1]).getAllByRole('option').map((o) => o.getAttribute('data-explorer-key'))).toEqual(['doc:m9', 'doc:m10', 'doc:m11'])
    })

    it('leaves a short last row short', async () => {
      virtual.rows = [62]
      await render(at(4), MANY)
      expect(keys()).toEqual(['doc:m248', 'doc:m249'])
    })

    it('numbers each option in the whole list, so a screen reader knows where it is though most tiles are not painted', async () => {
      virtual.rows = [1]
      await render(at(4), MANY)
      expect(tiles().map((o) => [o.getAttribute('aria-posinset'), o.getAttribute('aria-setsize')])).toEqual([
        ['5', '250'], ['6', '250'], ['7', '250'], ['8', '250'],
      ])
    })

    it('does not claim a total while more pages are unloaded (aria-setsize -1)', async () => {
      virtual.rows = [0]
      await render({ ...at(4), data: { hasNextPage: true } }, MANY)
      expect(tiles().map((o) => o.getAttribute('aria-setsize'))).toEqual(['-1', '-1', '-1', '-1'])
      expect(tiles()[0]).toHaveAttribute('aria-posinset', '1')
    })

    it('paints every tile, and asks the virtualiser for none, up to 200 items', async () => {
      virtual.rows = [0, 1]
      await render(at(4), files(200))
      expect(virtual.options?.enabled).toBe(false)
      expect(tiles()).toHaveLength(200)
      expect(tiles()[0]).not.toHaveAttribute('aria-posinset')
    })

    it('windows from the 201st item', async () => {
      virtual.rows = [0]
      await render(at(4), files(201))
      expect(virtual.options?.enabled).toBe(true)
      expect(tiles()).toHaveLength(4)
    })

    it('keeps the tab stop on the active tile while it is painted', async () => {
      virtual.rows = [0, 1]
      await render({ ...at(4), selection: { activeKey: 'doc:m5' } }, MANY)
      expect(tiles().map((o) => o.tabIndex)).toEqual([-1, -1, -1, -1, -1, 0, -1, -1])
    })

    it('moves the tab stop to the first tile in view when the active one is scrolled out of the window', async () => {
      virtual.rows = [10, 11, 12]
      virtual.range = { startIndex: 11, endIndex: 11 }
      await render({ ...at(4), selection: { activeKey: 'doc:m3' } }, MANY)
      const stops = tiles().filter((o) => o.tabIndex === 0)
      expect(stops).toHaveLength(1)
      expect(stops[0]).toHaveAttribute('data-explorer-key', 'doc:m44')
    })

    it('falls back to the first painted tile when the virtualiser reports no range yet', async () => {
      virtual.rows = [5, 6]
      await render({ ...at(4), selection: { activeKey: 'doc:m3' } }, MANY)
      expect(tiles().filter((o) => o.tabIndex === 0).map((o) => o.getAttribute('data-explorer-key'))).toEqual(['doc:m20'])
    })

    it('still opens, selects and drags the tiles it paints', async () => {
      virtual.rows = [0]
      const { user, value } = await render(at(4), MANY)
      await user.click(tile('doc:m1'))
      expect(value.selection.click).toHaveBeenCalledWith('doc:m1', expect.anything())
      await user.dblClick(tile('doc:m2'))
      expect(value.openItem).toHaveBeenCalledWith(MANY[2])
      expect(dnd.draggables.some((d) => d.id === 'doc:m3')).toBe(true)
    })

    describe('loading more by its own range', () => {
      it('loads the next page once the last painted tile is within 20 of the end, and not before', async () => {
        // 250 items, one column: the last painted tile is the last row's.
        virtual.rows = [226, 227, 228, 229]
        const { value } = await render({ data: { hasNextPage: true } }, MANY)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
        expect(tiles().map((o) => o.getAttribute('data-explorer-key')).pop()).toBe('doc:m229')
      })

      it('loads at the boundary: the last painted index is items.length - 20', async () => {
        virtual.rows = [227, 228, 229, 230]
        const { value } = await render({ data: { hasNextPage: true } }, MANY)
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('counts the last painted tile, not the last row: 4 columns', async () => {
        // Row 56 ends at tile 227 (short of 230); row 57 ends at 231.
        virtual.rows = [53, 54, 55, 56]
        const first = await render({ ...{ view: { columns: 4 } }, data: { hasNextPage: true } }, MANY)
        expect(first.value.data.fetchNextPage).not.toHaveBeenCalled()
        first.unmount()
        virtual.rows = [54, 55, 56, 57]
        const second = await render({ view: { columns: 4 }, data: { hasNextPage: true } }, MANY)
        expect(second.value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('loads nothing when there is no next page', async () => {
        virtual.rows = [246, 247, 248, 249]
        const { value } = await render({}, MANY)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
      })

      it('loads nothing while a page is on its way', async () => {
        virtual.rows = [246, 247, 248, 249]
        const { value } = await render({ data: { hasNextPage: true, isFetchingNextPage: true } }, MANY)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
      })

      it('loads nothing once the list has an error: a failed page is retried by hand, not in a loop', async () => {
        virtual.rows = [246, 247, 248, 249]
        const { user, value } = await render({ data: { hasNextPage: true, error: new Error('x') } }, MANY)
        expect(value.data.fetchNextPage).not.toHaveBeenCalled()
        await user.click(screen.getByRole('button', { name: 'Load more files' }))
        expect(value.data.fetchNextPage).toHaveBeenCalledTimes(1)
      })

      it('watches no sentinel: the window decides', async () => {
        virtual.rows = [0, 1]
        await render({ data: { hasNextPage: true } }, MANY)
        expect(FakeIntersectionObserver.live).toHaveLength(0)
      })

      it('keeps the footer after the listbox for a user who scrolls to the end', async () => {
        virtual.rows = [0]
        await render({ data: { hasNextPage: true } }, MANY)
        const list = screen.getByRole('listbox')
        const footer = screen.getByRole('button', { name: 'Load more files' })
        expect(list.contains(footer)).toBe(false)
        expect(scroller().contains(footer)).toBe(true)
        expect(list.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      })
    })

    describe('the scroller', () => {
      const registered = (register: ExplorerContextValue['registerScroller']) => {
        const calls = vi.mocked(register).mock.calls
        return calls[calls.length - 1][0]
      }

      it('is registered with the page: it brings the row of an index that is not painted into view', async () => {
        virtual.rows = [0]
        const { value } = await render(at(4), MANY)
        const scrollTo = registered(value.registerScroller)
        expect(scrollTo).toEqual(expect.any(Function))
        scrollTo!(100)
        expect(virtual.scrollToIndex).toHaveBeenCalledTimes(1)
        expect(virtual.scrollToIndex).toHaveBeenCalledWith(25)
        scrollTo!(103)
        expect(virtual.scrollToIndex).toHaveBeenLastCalledWith(25)
        scrollTo!(104)
        expect(virtual.scrollToIndex).toHaveBeenLastCalledWith(26)
      })

      it('follows the columns', async () => {
        virtual.rows = [0]
        const { value } = await render(at(3), MANY)
        registered(value.registerScroller)!(100)
        expect(virtual.scrollToIndex).toHaveBeenCalledWith(33)
      })

      it('is withdrawn when the tiles go away', async () => {
        virtual.rows = [0]
        const { value, unmount } = await render(at(4), MANY)
        unmount()
        expect(registered(value.registerScroller)).toBeNull()
      })
    })
  })

  // (200 rows or tiles with their menus and drag handles take a while to mount in jsdom.)
  describe('keyboard focus where the list becomes windowed (or stops being)', { timeout: 30_000 }, () => {
    // 201 items put the tiles inside row elements, so every tile is a new element and the focused
    // one is gone: focus must not fall to the body.
    const ALL = files(205)
    let resize: (n: number) => void
    function Host() {
      const [n, setN] = useState(200)
      resize = setN
      const items = useMemo(() => ALL.slice(0, n), [n])
      return (
        <>
          <input aria-label="elsewhere" />
          <FileTiles items={items} />
        </>
      )
    }
    // The fake `focusItem` does what the provider's does for a painted item.
    const focusItem = () => vi.fn((key: string) => tile(key)?.focus())
    const mountHost = (activeKey: string | null = 'doc:m1') => {
      virtual.rows = [0, 1, 2]
      return renderWithExplorer(<Host />, { value: { selection: { activeKey }, focusItem: focusItem() } })
    }

    it('(the premise) swaps the focused tile for another element, so focus falls to the body unless it is handed back', async () => {
      virtual.rows = [0, 1, 2]
      await renderWithExplorer(<Host />, { value: { selection: { activeKey: 'doc:m1' } } })
      const before = tile('doc:m1')
      act(() => before.focus())
      act(() => resize(201))
      expect(virtual.options?.enabled).toBe(true)
      expect(before.isConnected).toBe(false)
      expect(document.activeElement).toBe(document.body)
    })

    it('gives focus back to the active tile when the list becomes windowed under it', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      expect(tile('doc:m1')).toHaveFocus()
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(value.focusItem).toHaveBeenCalledWith('doc:m1', { scroll: false })
      expect(tile('doc:m1')).toHaveFocus()
    })

    it('does the same when the list stops being windowed', async () => {
      const { value } = await mountHost()
      act(() => resize(201))
      act(() => tile('doc:m1').focus())
      act(() => resize(200))
      expect(value.focusItem).toHaveBeenCalledWith('doc:m1', { scroll: false })
      expect(tile('doc:m1')).toHaveFocus()
    })

    it('leaves focus alone when it was somewhere else, and when it was nowhere', async () => {
      const first = await mountHost()
      act(() => resize(201))
      expect(first.value.focusItem).not.toHaveBeenCalled()
      first.unmount()

      const second = await mountHost()
      await second.user.click(screen.getByLabelText('elsewhere'))
      act(() => resize(201))
      expect(second.value.focusItem).not.toHaveBeenCalled()
      expect(screen.getByLabelText('elsewhere')).toHaveFocus()
    })

    it('leaves focus alone when it moved out of the list and then fell to the body, as it does when that field goes away', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => screen.getByLabelText('elsewhere').focus())
      act(() => screen.getByLabelText('elsewhere').blur())
      expect(document.activeElement).toBe(document.body)
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('keeps its claim to the focus through the blur Chrome fires as it removes the focused element (that blur has nowhere to go)', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => {
        fireEvent.blur(tile('doc:m1'))
      })
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledWith('doc:m1', { scroll: false })
    })

    it('acts only when the list becomes windowed: a new active item, with focus on the body, is left alone', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => tile('doc:m1').blur())
      expect(document.activeElement).toBe(document.body)
      value.selection.activeKey = 'doc:m2'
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
      act(() => tile('doc:m1').focus())
      act(() => tile('doc:m1').blur())
      expect(document.activeElement).toBe(document.body)
      await frame()
      act(() => resize(201))
      expect(document.activeElement).toBe(document.body)
      expect(value.focusItem).not.toHaveBeenCalled()
    })

    it('keeps the focus when its element is removed in the same breath as the blur (Chrome fires the blur as it removes it), after the frame as well', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => {
        fireEvent.blur(tile('doc:m1'))
        resize(201)
      })
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(value.focusItem).toHaveBeenCalledWith('doc:m1', { scroll: false })
      await frame()
      expect(value.focusItem).toHaveBeenCalledTimes(1)
    })

    it('keeps the focus when it comes back before the frame that would judge the blur', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => tile('doc:m1').blur())
      act(() => tile('doc:m1').focus())
      await frame()
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledWith('doc:m1', { scroll: false })
    })

    it('judges nothing once the list is gone', async () => {
      const cancel = vi.spyOn(window, 'cancelAnimationFrame')
      const { unmount } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => tile('doc:m1').blur())
      cancel.mockClear()
      unmount()
      expect(cancel).toHaveBeenCalledTimes(1)
    })

    it('does not insist: when handing focus back does not take, a later change leaves it alone', async () => {
      const { value } = await renderWithExplorer(<Host />, { value: { selection: { activeKey: 'doc:m1' }, focusItem: vi.fn() } })
      virtual.rows = [0, 1, 2]
      act(() => tile('doc:m1').focus())
      act(() => resize(201))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(document.body)
      act(() => resize(200))
      expect(value.focusItem).toHaveBeenCalledTimes(1)
    })

    it('does nothing when the list grows or shrinks without crossing the threshold', async () => {
      const { value } = await mountHost()
      act(() => tile('doc:m1').focus())
      act(() => resize(150))
      act(() => resize(199))
      expect(value.focusItem).not.toHaveBeenCalled()
      expect(tile('doc:m1')).toHaveFocus()
    })

    it('has nothing to restore when no item is active', async () => {
      const { value } = await mountHost(null)
      act(() => tile('doc:m0').focus())
      act(() => resize(201))
      expect(value.focusItem).not.toHaveBeenCalled()
    })
  })

  describe('in Arabic', () => {
    it('reads the listbox name and the folder count in Arabic', async () => {
      await render({}, ITEMS, { lang: 'ar' })
      expect(screen.getByRole('listbox', { name: arCommon.explorer.files })).toBeInTheDocument()
      expect(within(tile('folder:f1')).getByText(i18n.t('explorer.status.items', { count: 3 }))).toBeInTheDocument()
      expect(within(tile('folder:f1')).queryByText('3 items')).not.toBeInTheDocument()
    })

    it('puts the checkbox at the start edge with a logical inset, so it mirrors', async () => {
      await render({ selection: { selected: new Set(['doc:d1']) } }, ITEMS, { lang: 'ar' })
      expect(box('doc:d1')).toHaveClass('start-2')
      expect(box('doc:d1').className).not.toMatch(/\b(left|right)-/)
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

    it('has no axe violations while a page is on its way', async () => {
      await axeInModes(async (mode) => {
        const r = await render({ data: { hasNextPage: true, isFetchingNextPage: true } }, ITEMS, { mode })
        return { container: r.container, unmount: r.unmount }
      })
    })

    it('has no axe violations windowed', async () => {
      virtual.rows = [0, 1, 2]
      await axeInModes(async (mode) => {
        const r = await render({ view: { columns: 4 }, selection: { activeKey: 'doc:m1' }, data: { hasNextPage: true } }, files(250), { mode })
        return { container: r.container, unmount: r.unmount }
      })
    })
  })
})

// ── with the real provider ──

describe('FileTiles under the real provider', () => {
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
  /** What the page gives the tiles: the provider's `visibleItems`. Keeps the context for the test to drive. */
  function Region() {
    const value = useExplorer()
    useLayoutEffect(() => {
      ex = value
    })
    // The page's list region: where `focusItem` looks for a tile.
    return (
      <div ref={value.listRef} tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
        <FileTiles items={value.visibleItems} />
      </div>
    )
  }

  async function mount() {
    const view = await renderExplorerPage(<Region />)
    // The windowing cases mount 200 tiles: under a loaded machine that outlasts the default 1 s wait.
    await screen.findByRole('option', { name: /d1\.pdf/ }, { timeout: 30_000 })
    return view
  }

  it('lists the folders, then the files, from the data', async () => {
    await mount()
    expect(keys()).toEqual(['folder:f1', 'doc:d1', 'doc:d2'])
  })

  it('selects with the real selection: a click, a Shift click for the range, a Ctrl click to toggle', async () => {
    documentsApi.getDocuments.mockResolvedValue(page(['d1', 'd2', 'd3']))
    const { user } = await mount()
    await screen.findByRole('option', { name: /d3\.pdf/ })
    const selected = () => tiles().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.getAttribute('data-explorer-key'))

    await user.click(tile('doc:d1'))
    expect(selected()).toEqual(['doc:d1'])
    await user.keyboard('{Shift>}')
    await user.click(tile('doc:d3'))
    await user.keyboard('{/Shift}')
    expect(selected()).toEqual(['doc:d1', 'doc:d2', 'doc:d3'])
    await user.keyboard('{Control>}')
    await user.click(tile('doc:d2'))
    await user.keyboard('{/Control}')
    expect(selected()).toEqual(['doc:d1', 'doc:d3'])
  })

  it('the checkbox adds to the selection, and Shift on it adds the range; every checkbox shows once something is selected', async () => {
    documentsApi.getDocuments.mockResolvedValue(page(['d1', 'd2', 'd3']))
    const { user } = await mount()
    await screen.findByRole('option', { name: /d3\.pdf/ })
    const selected = () => tiles().filter((o) => o.getAttribute('aria-selected') === 'true').map((o) => o.getAttribute('data-explorer-key'))
    expect(box('doc:d3')).toHaveClass('opacity-0')

    await user.click(box('doc:d1'))
    expect(selected()).toEqual(['doc:d1'])
    expect(box('doc:d3')).toHaveClass('opacity-100')
    await user.keyboard('{Shift>}')
    await user.click(box('doc:d3'))
    await user.keyboard('{/Shift}')
    expect(selected()).toEqual(['doc:d1', 'doc:d2', 'doc:d3'])
    await user.click(box('doc:d2'))
    expect(selected()).toEqual(['doc:d1', 'doc:d3'])
  })

  it('keeps its tiles mounted through a selection change', async () => {
    const { user } = await mount()
    const name = within(tile('doc:d1')).getByText('d1.pdf')
    expect(name).not.toHaveClass('font-medium')
    await user.click(tile('doc:d1'))
    expect(within(tile('doc:d1')).getByText('d1.pdf')).toBe(name)
    expect(name).toHaveClass('font-medium')
  })

  it('opens a folder on double click: the address follows', async () => {
    const { user, router } = await mount()
    await user.dblClick(tile('folder:f1'))
    await waitFor(() => expect((router.state.location.search as { folder?: string }).folder).toBe('f1'))
  })

  it('opens Quick look from the context menu: the address gets the document', async () => {
    const { user, router } = await mount()
    fireEvent.contextMenu(tile('doc:d2'))
    await user.click(await screen.findByTestId('document-context-action-quick-look'))
    await waitFor(() => expect((router.state.location.search as { doc?: string }).doc).toBe('d2'))
  })

  it('gives focus back to the tile when the context menu closes', async () => {
    const { user } = await mount()
    act(() => tile('doc:d2').focus())
    fireEvent.contextMenu(tile('doc:d2'))
    await screen.findByTestId('document-context-menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(tile('doc:d2')).toHaveFocus())
  })

  it('makes the tile that takes focus the active item, and the one tab stop', async () => {
    await mount()
    expect(tiles().map((o) => o.tabIndex)).toEqual([0, -1, -1])
    act(() => tile('doc:d2').focus())
    await waitFor(() => expect(tiles().map((o) => o.tabIndex)).toEqual([-1, -1, 0]))
    expect(ex.selection.activeKey).toBe('doc:d2')
  })

  it('reports its columns to the provider', async () => {
    FakeResizeObserver.initialWidth = 700
    await mount()
    await waitFor(() => expect(ex.view.columns).toBe(4))
    act(() => FakeResizeObserver.live[0].fire(1000))
    await waitFor(() => expect(ex.view.columns).toBe(6))
  })

  it('loads the next page when the sentinel comes into range, once, and the sentinel leaves with the last page', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockResolvedValueOnce(page(['d3']))
    await mount()
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(1)
    const [observer] = FakeIntersectionObserver.live
    expect(observer.options?.root).toBe(scroller())

    observer.fire(false)
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(1)
    observer.fire(true)
    await screen.findByRole('option', { name: /d3\.pdf/ })
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
    expect(documentsApi.getDocuments.mock.calls[1][1]).toMatchObject({ 'pagination.page_token': 'p2' })
    expect(FakeIntersectionObserver.live).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Load more files' })).not.toBeInTheDocument()
  })

  it('rebuilds the sentinel, once, when a resize changes the columns (its look-ahead is 20 tiles of rows), and keeps it when it does not', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2'))
    await mount()
    // One column until the width is known: 20 rows.
    const [before] = FakeIntersectionObserver.live
    expect(before.options?.rootMargin).toBe(`0px 0px ${20 * 148}px 0px`)

    act(() => FakeResizeObserver.live[0].fire(1000))
    await waitFor(() => expect(ex.view.columns).toBe(6))
    expect(before.disconnected).toBe(true)
    expect(FakeIntersectionObserver.live).toHaveLength(1)
    const [after] = FakeIntersectionObserver.live
    expect(after.options?.rootMargin).toBe(`0px 0px ${Math.ceil(20 / 6) * 148}px 0px`)
    expect(after.options?.root).toBe(scroller())
    expect(after.observed).toHaveLength(1)

    // 1010px is still 6 columns: the same observer stays.
    const built = FakeIntersectionObserver.instances.length
    act(() => FakeResizeObserver.live[0].fire(1010))
    expect(ex.view.columns).toBe(6)
    expect(FakeIntersectionObserver.live).toEqual([after])
    expect(FakeIntersectionObserver.instances).toHaveLength(built)
  })

  it('does not retry a failed page by itself: the observer stays down, the button retries', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockRejectedValue(new Error('boom'))
    const { user } = await mount()
    // A real observer reports an element that is already in range the moment it starts watching it.
    FakeIntersectionObserver.autoIntersect = true
    FakeIntersectionObserver.live[0].fire(true)
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(FakeIntersectionObserver.live).toHaveLength(0))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
    expect(FakeIntersectionObserver.live).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Load more files' }))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(3))
  })

  it('keeps the focused tile when a refetch brings new item objects with the same keys', async () => {
    await mount()
    act(() => tile('doc:d1').focus())
    expect(tile('doc:d1')).toHaveFocus()
    const before = tile('doc:d1')

    documentsApi.getDocuments.mockResolvedValue({
      documents: [makeDoc({ id: 'd1' }), makeDoc({ id: 'd2', total_size_bytes: 4096 })],
      pagination: { next_page_token: '' },
    })
    act(() => ex.data.refetch())
    await waitFor(() => expect(tile('doc:d2')).toHaveTextContent(formatFileSize(4096)))
    expect(tile('doc:d1')).toBe(before)
    expect(document.activeElement).toBe(before)
  })

  it('keeps keyboard focus on the active tile when a page takes the list past the window threshold', async () => {
    // The folder and 199 files make 200 items; the next page's file makes 201, and the tiles are windowed.
    virtual.rows = [0, 1, 2]
    const ids = Array.from({ length: 199 }, (_, i) => `d${i + 1}`)
    documentsApi.getDocuments.mockResolvedValueOnce(page(ids, 'p2')).mockResolvedValueOnce(page(['x1']))
    await mount()
    expect(tiles()).toHaveLength(200)
    act(() => tile('doc:d1').focus())
    await waitFor(() => expect(ex.selection.activeKey).toBe('doc:d1'), { timeout: 30_000 })

    act(() => FakeIntersectionObserver.live[0].fire(true))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2), { timeout: 30_000 })
    await waitFor(() => expect(tiles()).toHaveLength(3), { timeout: 30_000 })
    expect(tile('doc:d1')).toHaveFocus()
    // 200 tiles with their menus and drag handles take a while in jsdom.
  }, 60_000)

  it('does not scroll the view back to the active tile when the window has left it', async () => {
    // The active tile (d1) is not among the windowed rows: handing focus back must not scroll to it.
    virtual.rows = [5, 6]
    const ids = Array.from({ length: 199 }, (_, i) => `d${i + 1}`)
    documentsApi.getDocuments.mockResolvedValueOnce(page(ids, 'p2')).mockResolvedValueOnce(page(['x1']))
    await mount()
    act(() => tile('doc:d1').focus())
    await waitFor(() => expect(ex.selection.activeKey).toBe('doc:d1'), { timeout: 30_000 })

    act(() => FakeIntersectionObserver.live[0].fire(true))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2), { timeout: 30_000 })
    await waitFor(() => expect(tiles()).toHaveLength(2), { timeout: 30_000 })
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
    expect(virtual.scrollToIndex).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  }, 60_000)

  it('does not pull focus back into the list, or scroll to the active tile, when the user clicked the page background before the list became windowed', async () => {
    // The active tile (d1) is not among the windowed rows: handing focus back would scroll to it.
    virtual.rows = [5, 6]
    const ids = Array.from({ length: 199 }, (_, i) => `d${i + 1}`)
    documentsApi.getDocuments.mockResolvedValueOnce(page(ids, 'p2')).mockResolvedValueOnce(page(['x1']))
    await mount()
    act(() => tile('doc:d1').focus())
    await waitFor(() => expect(ex.selection.activeKey).toBe('doc:d1'), { timeout: 30_000 })
    // A click on the background: focus to the body, the tile still there; the user scrolls on.
    act(() => tile('doc:d1').blur())
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })

    act(() => FakeIntersectionObserver.live[0].fire(true))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2), { timeout: 30_000 })
    await waitFor(() => expect(tiles()).toHaveLength(2), { timeout: 30_000 })
    expect(document.activeElement).toBe(document.body)
    expect(virtual.scrollToIndex).not.toHaveBeenCalled()
  }, 60_000)

  it('"Load more files" fetches the next page by hand', async () => {
    documentsApi.getDocuments.mockResolvedValueOnce(page(['d1', 'd2'], 'p2')).mockResolvedValueOnce(page(['d3']))
    const { user } = await mount()
    await user.click(await screen.findByRole('button', { name: 'Load more files' }))
    await screen.findByRole('option', { name: /d3\.pdf/ })
    expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2)
  })
})
