import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { focusManager } from '@tanstack/react-query'
import { useMemo, useState, useSyncExternalStore } from 'react'

import type { Folder, Workspace } from '@/types/api'
import { expectNoAxeViolations } from '@/test/axe'

import type { ActiveDrag } from '../dnd'
import { toFileItem, toFolderItem } from '../explorerItem'
import { FolderTree } from '../FolderTree'
import { axeInModes, makeDoc, makeFolder, renderWithExplorer, type DeepPartial } from './harness'
import { ExplorerContext, useExplorer, type ExplorerContextValue } from '../ExplorerProvider'

const api = vi.hoisted(() => ({ getFolders: vi.fn(), getWorkspaces: vi.fn() }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...api }))

// dnd-kit decides `isOver` from pointer geometry, which jsdom does not have: the tests say which
// target a drag hovers (by its `folderId`, or 'root'), and everything else is real: `useDropTarget`
// judges the drag in flight (`DndRulesContext`) with `isDropAllowed`. The targets it was called with
// are kept, in call order.
const dnd = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return {
    over: null as string | null,
    targets: [] as unknown[],
    set(id: string | null) {
      dnd.over = id
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
})
vi.mock('../dnd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dnd')>()
  return {
    ...actual,
    useDropTarget: (target: Parameters<typeof actual.useDropTarget>[0]) => {
      dnd.targets.push(target)
      return actual.useDropTarget(target)
    },
  }
})
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      const over = useSyncExternalStore(dnd.subscribe, () => dnd.over)
      const data = args.data as { root?: boolean; folderId: string | null } | undefined
      const id = data === undefined ? undefined : data.root ? 'root' : data.folderId
      return { ...actual.useDroppable(args), isOver: !args.disabled && id !== undefined && over === id }
    },
  }
})

// A count that renders a portal: the item holds a node whose DOM lives under <body>, as a menu or a
// dialog opened from an item would, and whose events still bubble through React into the tree.
const portal = vi.hoisted(() => ({ on: false }))
vi.mock('@/lib/formatters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/formatters')>()
  const { createPortal } = await import('react-dom')
  const { createElement } = await import('react')
  return {
    ...actual,
    formatNumber: (n: number | string, opts?: Intl.NumberFormatOptions) =>
      portal.on && n === 7
        ? (createPortal(
            createElement(
              'div',
              null,
              createElement('input', { 'data-testid': 'portal-input' }),
              // Even something that calls itself an item of the tree is not one when it is not in the tree.
              createElement('div', { 'data-testid': 'portal-item', role: 'treeitem', 'data-tree-key': 'f2', tabIndex: -1 }),
            ),
            document.body,
          ) as unknown as string)
        : actual.formatNumber(n, opts),
  }
})

const WORKSPACE: Workspace = { id: 'ws-1', name: 'Contracts', document_count: 0, member_count: 1, created_at: '2026-01-01T09:00:00Z' }
const OTHERS: Workspace[] = [
  WORKSPACE,
  { ...WORKSPACE, id: 'ws-2', name: 'Archive' },
  { ...WORKSPACE, id: 'ws-3', name: 'Legal' },
]
const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' })
// Counts arrive as strings (proto int64): 1 document + 2 subfolders = 3.
const NDAS = makeFolder({
  id: 'f1',
  name: 'NDAs',
  parent_folder_id: undefined,
  document_count: '1' as unknown as number,
  child_folder_count: '2' as unknown as number,
})
const INVOICES = makeFolder({ id: 'f2', name: 'Invoices', parent_folder_id: undefined, document_count: 7 })
const US = makeFolder({ id: 'f1a', name: 'US', parent_folder_id: 'f1', child_folder_count: 1 })
const UK = makeFolder({ id: 'f1b', name: 'UK', parent_folder_id: 'f1' })
const NY = makeFolder({ id: 'f1a1', name: 'New York', parent_folder_id: 'f1a' })

function serve(over: Record<string, Folder[]> = {}) {
  const lists: Record<string, Folder[]> = { '': [ROOT, NDAS, INVOICES], f1: [US, UK], f1a: [NY], ...over }
  api.getFolders.mockImplementation(async (_ws: string, parent?: string) => lists[parent ?? ''] ?? [])
}

beforeEach(() => {
  serve()
  api.getWorkspaces.mockResolvedValue(OTHERS)
})

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  focusManager.setFocused(undefined)
  portal.on = false
  dnd.over = null
  dnd.targets = []
})

// The drags the tree judges: a document dragged from the root folder, and a folder.
const DOC_DRAG: ActiveDrag = { items: [toFileItem(makeDoc({ id: 'dx' }))], label: 'dx.pdf', count: 1 }
const FOLDER_DRAG: ActiveDrag = { items: [toFolderItem(makeFolder({ id: 'f9', name: 'Moving' }))], label: 'Moving', count: 1 }

const base: DeepPartial<ExplorerContextValue> = { data: { workspace: WORKSPACE, rootFolder: ROOT }, dnd: { activeDrag: DOC_DRAG } }

async function renderTree(
  over: DeepPartial<ExplorerContextValue> = {},
  opts: { lang?: 'ar'; onPicked?: () => void } = {},
) {
  const rendered = await renderWithExplorer(<FolderTree onPicked={opts.onPicked} />, {
    lang: opts.lang,
    value: { ...base, ...over, data: { ...base.data, ...over.data } },
  })
  // The top-level list has arrived once the first folder is listed.
  await screen.findByRole('treeitem', { name: 'NDAs' })
  return rendered
}

const item = (name: string) => screen.getByRole('treeitem', { name })
const names = () => screen.getAllByRole('treeitem').map((el) => el.getAttribute('aria-level') + ' ' + (el.querySelector('[data-tree-name]')?.textContent ?? ''))

describe('FolderTree', () => {
  describe('structure', () => {
    it('is a navigation landmark named "Folders" around one tree named after its section', async () => {
      await renderTree()
      const nav = screen.getByRole('navigation', { name: 'Folders' })
      expect(nav).toHaveClass('w-[232px]', 'flex-none', 'flex-col', 'gap-4', 'overflow-y-auto', 'border-e', 'px-2', 'py-2.5')
      expect(within(nav).getByRole('tree', { name: 'This workspace' })).toBeInTheDocument()
      expect(screen.getAllByRole('tree')).toHaveLength(1)
    })

    it('takes the caller\'s classes over its own', async () => {
      await renderWithExplorer(<FolderTree className="w-full" />, { value: base })
      expect(screen.getByRole('navigation', { name: 'Folders' })).toHaveClass('w-full')
      expect(screen.getByRole('navigation', { name: 'Folders' })).not.toHaveClass('w-[232px]')
    })

    it('starts with the workspace at level 1, open, and its top-level folders at level 2', async () => {
      await renderTree()
      const root = item('Contracts')
      expect(root).toHaveAttribute('aria-level', '1')
      expect(root).toHaveAttribute('aria-expanded', 'true')
      expect(root.querySelector(':scope > [role="group"]')).not.toBeNull()
      expect(names()).toEqual(['1 Contracts', '2 Invoices', '2 NDAs'])
    })

    it('lists what is inside the root folder at the top, beside the parentless folders', async () => {
      serve({ root: [makeFolder({ id: 'f3', name: 'QA Transfer Target', parent_folder_id: 'root' })] })
      await renderTree()
      const inside = await screen.findByRole('treeitem', { name: /QA Transfer Target/ })
      expect(inside).toHaveAttribute('aria-level', '2')
      expect(item('NDAs')).toHaveAttribute('aria-level', '2')
    })

    it('does not list the workspace\'s root folder', async () => {
      await renderTree()
      expect(screen.queryByRole('treeitem', { name: 'Root' })).not.toBeInTheDocument()
    })

    it('names an item after its folder alone: the subtree and the count are not part of the name', async () => {
      const user = (await renderTree()).user
      await user.click(screen.getByRole('treeitem', { name: 'NDAs' }))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('treeitem', { name: 'US' })
      expect(item('NDAs')).toHaveAccessibleName('NDAs')
      // Described by its count with the unit, not by a bare number.
      expect(item('NDAs')).toHaveAccessibleDescription('3 items')
      expect(item('Invoices')).toHaveAccessibleDescription('7 items')
    })

    it('says "1 item" for one, and keeps the number on screen as the only visible count', async () => {
      serve({ '': [ROOT, { ...INVOICES, document_count: 1 }] })
      await renderWithExplorer(<FolderTree />, { value: base })
      const invoices = await screen.findByRole('treeitem', { name: 'Invoices' })
      expect(invoices).toHaveAccessibleDescription('1 item')
      const visible = invoices.querySelector('[data-tree-count]') as HTMLElement
      expect(visible).toHaveTextContent(/^1$/)
      // The visible number is not read a second time next to the sentence.
      expect(visible).toHaveAttribute('aria-hidden', 'true')
    })

    it('shows the count of items (documents plus subfolders) from string counts', async () => {
      await renderTree()
      const count = item('NDAs').querySelector('[data-tree-count]') as HTMLElement
      expect(count).toHaveTextContent(/^3$/)
      expect(count).toHaveClass('text-xs', 'tabular-nums', 'text-muted-foreground')
      expect(item('Invoices').querySelector('[data-tree-count]') as HTMLElement).toHaveTextContent(/^7$/)
    })

    it('gives a folder name the direction of its own text and cuts a long one', async () => {
      await renderTree()
      const name = item('NDAs').querySelector('[data-tree-name]') as HTMLElement
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveClass('truncate')
    })

    it('draws a folder row 32px high, indented 28px, and the workspace row with its own padding', async () => {
      await renderTree()
      const row = item('NDAs').firstElementChild as HTMLElement
      expect(row).toHaveClass('h-8', 'gap-2', 'pe-2', 'rounded-lg')
      expect(row.style.paddingInlineStart).toBe('28px')
      const rootRow = item('Contracts').firstElementChild as HTMLElement
      expect(rootRow).toHaveClass('h-8', 'gap-1.5', 'ps-1', 'pe-2', 'rounded-lg')
    })

    it('labels its sections with ids of its own, so two trees can stand side by side', async () => {
      await renderWithExplorer(
        <>
          <FolderTree />
          <FolderTree />
        </>,
        { value: base },
      )
      await waitFor(() => expect(screen.getAllByRole('treeitem', { name: 'NDAs' })).toHaveLength(2))
      const trees = screen.getAllByRole('tree', { name: 'This workspace' })
      expect(trees).toHaveLength(2)
      const ids = trees.map((t) => t.getAttribute('aria-labelledby'))
      expect(ids[0]).not.toBe(ids[1])
      expect(document.querySelectorAll('[id]:not([id=""])').length).toBe(new Set([...document.querySelectorAll('[id]')].map((e) => e.id)).size)
    })
  })

  describe('expanding', () => {
    it('marks a folder with subfolders as closed, and one without as neither', async () => {
      await renderTree()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      expect(item('Invoices')).not.toHaveAttribute('aria-expanded')
    })

    it('reports a list that failed to load itself (its error row), so the client\'s own toast is off for the top-level list too', async () => {
      await renderTree()
      expect(api.getFolders).toHaveBeenCalledWith('ws-1', undefined, { suppressErrorToast: true })
    })

    it('loads nothing below a closed folder', async () => {
      await renderTree()
      // The top level's two lists: the parentless folders and what is inside the root folder.
      expect(api.getFolders.mock.calls.map((c) => c.slice(0, 2))).toEqual([['ws-1', undefined], ['ws-1', 'root']])
    })

    it('opens a closed folder with the arrow that points the way the text reads, and loads its subfolders', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() => expect(api.getFolders).toHaveBeenCalledWith('ws-1', 'f1', { suppressErrorToast: true }))
      await screen.findByRole('treeitem', { name: 'US' })
      expect(names()).toEqual(['1 Contracts', '2 Invoices', '2 NDAs', '3 UK', '3 US'])
    })

    it('opens and closes from the chevron without opening the folder', async () => {
      const { user, value } = await renderTree()
      const chevron = item('NDAs').querySelector('[data-tree-chevron]') as HTMLElement
      await user.click(chevron)
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      await user.click(chevron)
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      expect(value.history.go).not.toHaveBeenCalled()
    })

    it('has an arrow whose target is bigger than its glyph, still mouse-only and hidden from assistive tech', async () => {
      await renderTree()
      const chevron = item('NDAs').querySelector('[data-tree-chevron]') as HTMLElement
      // A pseudo-element reaches the row's height and 4px to each side; the 16px glyph does not move.
      expect(chevron).toHaveClass('size-4', 'before:absolute', 'before:-inset-x-1', 'before:-inset-y-2')
      expect(chevron).toHaveAttribute('aria-hidden', 'true')
      expect(chevron).not.toHaveAttribute('tabindex')
      expect(item('Contracts').querySelector('[data-tree-chevron]')).toHaveClass('before:-inset-y-2')
    })

    it('closes and opens the workspace', async () => {
      const { user } = await renderTree()
      await user.click(item('Contracts').querySelector('[data-tree-chevron]') as HTMLElement)
      expect(item('Contracts')).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('treeitem', { name: 'NDAs' })).not.toBeInTheDocument()
      await user.click(item('Contracts').querySelector('[data-tree-chevron]') as HTMLElement)
      expect(screen.getByRole('treeitem', { name: 'NDAs' })).toBeInTheDocument()
    })

    it('starts with the ancestors of the open folder open, and the open folder\'s item current', async () => {
      const us = US
      await renderTree({ search: { folder: 'f1a1' }, data: { folder: NY, ancestors: [NDAS, us], cwdId: 'f1a1' } })
      await screen.findByRole('treeitem', { name: 'New York' })
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      expect(item('US')).toHaveAttribute('aria-expanded', 'true')
      expect(names()).toEqual(['1 Contracts', '2 Invoices', '2 NDAs', '3 UK', '3 US', '4 New York'])
      const current = document.querySelectorAll('[aria-current="location"]')
      expect(current).toHaveLength(1)
      expect(current[0]).toBe(item('New York'))
      expect(item('New York').firstElementChild).toHaveClass('bg-accent', 'font-medium')
    })

    it('opens the ancestors when they arrive after the tree did, and not again once the user has closed one', async () => {
      // The data hook delivers the chain a moment after the folder: the same tree, a new context value.
      function Late() {
        const outer = useExplorer()
        const [arrived, setArrived] = useState(false)
        const value = useMemo(
          () => ({ ...outer, data: { ...outer.data, ancestors: arrived ? [NDAS] : [] } }),
          [outer, arrived],
        )
        return (
          <ExplorerContext.Provider value={value}>
            <button onClick={() => setArrived(true)}>arrive</button>
            <FolderTree />
          </ExplorerContext.Provider>
        )
      }
      const { user } = await renderWithExplorer(<Late />, { value: { ...base, search: { folder: 'f1a' }, data: { ...base.data, folder: US } } })
      await screen.findByRole('treeitem', { name: 'NDAs' })
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      await user.click(screen.getByRole('button', { name: 'arrive' }))
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      expect(await screen.findByRole('treeitem', { name: 'US' })).toHaveAttribute('aria-current', 'location')
      // The same chain again (a refetch) does not open what the user closed.
      await user.click(item('NDAs').querySelector('[data-tree-chevron]') as HTMLElement)
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
    })

    it('marks the workspace as current at the root, and no folder', async () => {
      await renderTree()
      expect(item('Contracts')).toHaveAttribute('aria-current', 'location')
      expect(item('Contracts').firstElementChild).toHaveClass('bg-accent', 'font-medium')
      expect(document.querySelectorAll('[aria-current="location"]')).toHaveLength(1)
    })
  })

  describe('the keyboard', () => {
    it('is one tab stop: the current item\'s, else the workspace\'s', async () => {
      await renderTree()
      const stops = screen.getAllByRole('treeitem').filter((el) => el.tabIndex === 0)
      expect(stops).toEqual([item('Contracts')])
      expect(screen.getAllByRole('treeitem').filter((el) => el.tabIndex === -1)).toHaveLength(2)
    })

    it('makes the item that has focus the tab stop', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      expect(item('NDAs')).toHaveFocus()
      expect(screen.getAllByRole('treeitem').filter((el) => el.tabIndex === 0)).toEqual([item('NDAs')])
    })

    it('moves with Down and Up through the visible items', async () => {
      const { user } = await renderTree()
      act(() => item('Contracts').focus())
      await user.keyboard('{ArrowDown}')
      expect(item('Invoices')).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(item('NDAs')).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(item('NDAs')).toHaveFocus()
      await user.keyboard('{ArrowUp}')
      expect(item('Invoices')).toHaveFocus()
    })

    it('goes through an open folder\'s subfolders in the order they show', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('treeitem', { name: 'UK' })
      await user.keyboard('{ArrowDown}')
      expect(item('UK')).toHaveFocus()
      await user.keyboard('{ArrowDown}')
      expect(item('US')).toHaveFocus()
    })

    it('goes to the first and the last with Home and End', async () => {
      const { user } = await renderTree()
      act(() => item('Invoices').focus())
      await user.keyboard('{End}')
      expect(item('NDAs')).toHaveFocus()
      await user.keyboard('{Home}')
      expect(item('Contracts')).toHaveFocus()
    })

    it('moves to the first child with the opening arrow on an open folder, and does nothing on a leaf', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('treeitem', { name: 'UK' })
      await user.keyboard('{ArrowRight}')
      expect(item('UK')).toHaveFocus()
      await user.keyboard('{ArrowRight}')
      expect(item('UK')).toHaveFocus()
    })

    it('closes an open folder with the closing arrow, and moves a closed one\'s focus to its parent', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('treeitem', { name: 'UK' })
      await user.keyboard('{ArrowDown}{ArrowLeft}')
      expect(item('NDAs')).toHaveFocus()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      await user.keyboard('{ArrowLeft}')
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      expect(item('NDAs')).toHaveFocus()
      await user.keyboard('{ArrowLeft}')
      expect(item('Contracts')).toHaveFocus()
      await user.keyboard('{ArrowLeft}')
      expect(item('Contracts')).toHaveAttribute('aria-expanded', 'false')
    })

    it('mirrors the opening and closing arrows in Arabic', async () => {
      const { user } = await renderTree({}, { lang: 'ar' })
      const at = (key: string) => document.querySelector(`[data-tree-key="${key}"]`) as HTMLElement
      await user.click(at('f1'))
      expect(at('f1')).toHaveFocus()
      // Right is "back" in Arabic: on a closed folder it goes to the parent, and does not open.
      await user.keyboard('{ArrowRight}')
      expect(at(':root')).toHaveFocus()
      expect(at('f1')).toHaveAttribute('aria-expanded', 'false')
      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowLeft}')
      expect(at('f1')).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() => expect(at('f1a')).not.toBeNull())
      // Left on an open folder goes to its first subfolder; Right closes a subfolder's way back up.
      await user.keyboard('{ArrowLeft}')
      expect(at('f1b')).toHaveFocus()
      await user.keyboard('{ArrowRight}')
      expect(at('f1')).toHaveFocus()
      await user.keyboard('{ArrowRight}')
      expect(at('f1')).toHaveAttribute('aria-expanded', 'false')
    })

    it('opens the folder with Enter and Space, and tells the caller', async () => {
      const onPicked = vi.fn()
      const { user, value } = await renderTree({}, { onPicked })
      await user.click(item('NDAs'))
      vi.mocked(value.history.go).mockClear()
      onPicked.mockClear()
      await user.keyboard('{Enter}')
      expect(value.history.go).toHaveBeenLastCalledWith('f1')
      expect(onPicked).toHaveBeenCalledTimes(1)
      await user.keyboard('{ArrowUp}')
      await user.keyboard(' ')
      expect(value.history.go).toHaveBeenLastCalledWith('f2')
      expect(onPicked).toHaveBeenCalledTimes(2)
    })

    it('opens the workspace root with Enter on it', async () => {
      const { user, value } = await renderTree()
      act(() => item('Contracts').focus())
      await user.keyboard('{Enter}')
      expect(value.history.go).toHaveBeenCalledWith(null)
    })

    it('goes up a folder with Backspace and Alt+ArrowUp, tells the caller, and keeps focus where it is', async () => {
      const onPicked = vi.fn()
      const { user, value } = await renderTree({}, { onPicked })
      await user.click(item('NDAs'))
      vi.mocked(value.history.go).mockClear()
      await user.keyboard('{Backspace}')
      expect(value.history.up).toHaveBeenCalledTimes(1)
      expect(onPicked).toHaveBeenCalledTimes(1)
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(value.history.up).toHaveBeenCalledTimes(2)
      expect(onPicked).toHaveBeenCalledTimes(2)
      expect(item('NDAs')).toHaveFocus()
      expect(value.history.go).not.toHaveBeenCalled()
    })

    it('does not tell the caller of keys that move nothing but focus', async () => {
      const onPicked = vi.fn()
      const { user } = await renderTree({}, { onPicked })
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowUp}{ArrowDown}{Home}{End}{ArrowRight}{ArrowLeft}')
      expect(onPicked).not.toHaveBeenCalled()
    })

    it('leaves keys with Ctrl or Meta to the browser', async () => {
      const { user, value } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{Control>}{ArrowUp}{/Control}')
      await user.keyboard('{Meta>}{Backspace}{/Meta}')
      expect(item('NDAs')).toHaveFocus()
      expect(value.history.up).not.toHaveBeenCalled()
    })

    it('ignores keys that come from anything but one of its own items', async () => {
      const { user, value } = await renderTree()
      await user.click(item('NDAs'))
      // A field inside an item, and a field in a portal that bubbles through React into the tree.
      const input = document.createElement('input')
      item('NDAs').appendChild(input)
      for (const key of ['Enter', 'Backspace', 'ArrowDown', 'Home', 'ArrowRight']) fireEvent.keyDown(input, { key })
      expect(value.history.go).not.toHaveBeenCalled()
      expect(value.history.up).not.toHaveBeenCalled()
      expect(item('NDAs')).toHaveFocus()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
    })

    it('ignores a key that bubbles out of a portal an item renders', async () => {
      portal.on = true
      const { value } = await renderTree()
      const input = await screen.findByTestId('portal-input')
      expect(screen.getByRole('tree').contains(input)).toBe(false)
      const impostor = screen.getByTestId('portal-item')
      for (const key of ['Enter', ' ', 'Backspace', 'ArrowDown', 'ArrowRight', 'Home']) {
        fireEvent.keyDown(input, { key })
        fireEvent.keyDown(impostor, { key })
      }
      expect(value.history.go).not.toHaveBeenCalled()
      expect(value.history.up).not.toHaveBeenCalled()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
    })

    it('does not prevent the default of keys it does not handle', async () => {
      await renderTree()
      act(() => item('NDAs').focus())
      const event = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
      item('NDAs').dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    })
  })

  describe('opening a folder with the mouse', () => {
    it('opens it from a click on its row, and tells the caller', async () => {
      const onPicked = vi.fn()
      const { user, value } = await renderTree({}, { onPicked })
      await user.click(item('NDAs').querySelector('[data-tree-name]') as HTMLElement)
      expect(value.history.go).toHaveBeenCalledWith('f1')
      expect(onPicked).toHaveBeenCalledTimes(1)
    })

    it('does not open the folder for a click inside a portal an item renders', async () => {
      portal.on = true
      const { user, value } = await renderTree()
      await user.click(await screen.findByTestId('portal-input'))
      expect(value.history.go).not.toHaveBeenCalled()
    })

    it('opens the workspace root from a click on its name', async () => {
      const { user, value } = await renderTree({ search: { folder: 'f1' }, data: { folder: NDAS, ancestors: [] } })
      await user.click(item('Contracts').querySelector('[data-tree-name]') as HTMLElement)
      expect(value.history.go).toHaveBeenCalledWith(null)
    })

    it('opens the subfolder, not the folder around it, from a click on the subfolder\'s row', async () => {
      const { user, value } = await renderTree()
      await user.click(item('NDAs').querySelector('[data-tree-chevron]') as HTMLElement)
      await screen.findByRole('treeitem', { name: 'UK' })
      await user.click(item('UK').querySelector('[data-tree-name]') as HTMLElement)
      expect(value.history.go).toHaveBeenCalledTimes(1)
      expect(value.history.go).toHaveBeenCalledWith('f1b')
    })
  })

  describe('the tab stop', () => {
    // The data hook's location changes from outside the tree (the list, the path): a stand-in with a button for it.
    function Navigates() {
      const outer = useExplorer()
      const [folder, setFolder] = useState<string | undefined>(undefined)
      const value = useMemo(() => ({ ...outer, search: folder ? { folder } : {} }), [outer, folder])
      return (
        <ExplorerContext.Provider value={value}>
          <button onClick={() => setFolder('f2')}>go to Invoices</button>
          <button onClick={() => setFolder(undefined)}>go to the workspace</button>
          <FolderTree />
        </ExplorerContext.Provider>
      )
    }
    const stop = () => screen.getAllByRole('treeitem').filter((el) => el.tabIndex === 0)

    it('follows the location when the folder changes from outside the tree', async () => {
      const { user } = await renderWithExplorer(<Navigates />, { value: base })
      await screen.findByRole('treeitem', { name: 'Invoices' })
      expect(stop()).toEqual([item('Contracts')])
      await user.click(screen.getByRole('button', { name: 'go to Invoices' }))
      expect(item('Invoices')).toHaveAttribute('aria-current', 'location')
      expect(stop()).toEqual([item('Invoices')])
      await user.click(screen.getByRole('button', { name: 'go to the workspace' }))
      expect(stop()).toEqual([item('Contracts')])
    })

    it('stays where the user\'s focus is when the folder changes from inside the tree', async () => {
      const { user } = await renderWithExplorer(<Navigates />, { value: base })
      await user.click(await screen.findByRole('treeitem', { name: 'NDAs' }))
      expect(stop()).toEqual([item('NDAs')])
      // Something else moves the location while focus is in the tree (a key that opens a folder does).
      act(() => void screen.getByRole('button', { name: 'go to Invoices' }).click())
      expect(item('Invoices')).toHaveAttribute('aria-current', 'location')
      expect(stop()).toEqual([item('NDAs')])
    })

    it('is the workspace\'s item while the open folder\'s is not there yet, and the folder\'s once it is', async () => {
      // The open folder is one level down, in a folder that opens when its list arrives.
      let release!: (f: Folder[]) => void
      const pending = new Promise<Folder[]>((resolve) => (release = resolve))
      api.getFolders.mockImplementation((_ws: string, parent?: string) => (parent === 'f1' ? pending : Promise.resolve([ROOT, NDAS, INVOICES])))
      await renderWithExplorer(<FolderTree />, { value: { ...base, search: { folder: 'f1b' }, data: { ...base.data, folder: UK, ancestors: [NDAS] } } })
      await screen.findByRole('treeitem', { name: 'NDAs' })
      expect(screen.getAllByRole('treeitem').filter((el) => el.tabIndex === 0)).toEqual([item('Contracts')])
      await act(async () => release([US, UK]))
      await waitFor(() => expect(item('UK').tabIndex).toBe(0))
      expect(item('Contracts').tabIndex).toBe(-1)
    })
  })

  describe('drop targets', () => {
    it('makes the workspace a drop into the root FOLDER, and each folder a drop into itself', async () => {
      await renderTree()
      const targets = new Set(dnd.targets.map((t) => JSON.stringify(t)))
      expect(targets).toEqual(
        new Set([JSON.stringify({ root: true, folderId: 'root' }), JSON.stringify({ folderId: 'f1' }), JSON.stringify({ folderId: 'f2' })]),
      )
    })

    it('puts the workspace in no drop target while its root folder is unknown', async () => {
      await renderTree({ data: { rootFolder: undefined } })
      expect(dnd.targets).toContain(null)
      expect(dnd.targets).not.toContainEqual(expect.objectContaining({ root: true }))
      // The folders still take drops.
      expect(dnd.targets).toContainEqual({ folderId: 'f1' })
    })

    it('draws the ring of a drag over a folder, on its row', async () => {
      await renderTree()
      act(() => dnd.set('f2'))
      expect(item('Invoices').firstElementChild).toHaveClass('outline', 'outline-primary')
      expect(item('NDAs').firstElementChild).not.toHaveClass('outline')
      act(() => dnd.set(null))
      expect(item('Invoices').firstElementChild).not.toHaveClass('outline')
    })

    it('judges a drag with the real rules: from a subfolder, the workspace and a folder both take a folder, and it refuses itself', async () => {
      await renderTree({ dnd: { activeDrag: { items: [toFolderItem(INVOICES)], label: 'Invoices', count: 1 } }, data: { cwdId: 'f-open' } })
      const workspaceRow = item('Contracts').firstElementChild as HTMLElement
      const ndasRow = item('NDAs').firstElementChild as HTMLElement
      const invoicesRow = item('Invoices').firstElementChild as HTMLElement
      act(() => dnd.set('root'))
      expect(workspaceRow).toHaveClass('outline', 'outline-primary')
      expect(workspaceRow).not.toHaveClass('outline-destructive')
      act(() => dnd.set('f2'))
      expect(invoicesRow).toHaveClass('outline', 'outline-destructive', 'cursor-not-allowed')
      act(() => dnd.set('f1'))
      expect(ndasRow).toHaveClass('outline', 'outline-primary')
      expect(workspaceRow).not.toHaveClass('outline')
    })

    it('refuses a folder on the workspace when it already sits on the top level', async () => {
      await renderTree({ dnd: { activeDrag: FOLDER_DRAG }, data: { cwdId: 'root' } })
      const workspaceRow = item('Contracts').firstElementChild as HTMLElement
      act(() => dnd.set('root'))
      expect(workspaceRow).toHaveClass('outline', 'outline-destructive', 'cursor-not-allowed')
    })

    it('takes a dragged folder onto another folder', async () => {
      await renderTree({ dnd: { activeDrag: FOLDER_DRAG } })
      const workspaceRow = item('Contracts').firstElementChild as HTMLElement
      const invoicesRow = item('Invoices').firstElementChild as HTMLElement
      act(() => dnd.set('f2'))
      expect(invoicesRow).toHaveClass('outline', 'outline-primary')
      expect(invoicesRow).not.toHaveClass('outline-destructive')
      expect(workspaceRow).not.toHaveClass('outline')
    })

    it('lets the workspace take a document from a subfolder, and refuses the folder it is already in', async () => {
      await renderTree({ dnd: { activeDrag: DOC_DRAG }, data: { cwdId: 'f1' } })
      const workspaceRow = item('Contracts').firstElementChild as HTMLElement
      act(() => dnd.set('root'))
      expect(workspaceRow).toHaveClass('outline-primary')
      act(() => dnd.set('f1'))
      expect(item('NDAs').firstElementChild).toHaveClass('outline-destructive', 'cursor-not-allowed')
    })

    it('opens a closed folder that a drag has hovered for 700ms, and not before', async () => {
      await renderTree()
      vi.useFakeTimers()
      act(() => dnd.set('f1'))
      act(() => void vi.advanceTimersByTime(699))
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      act(() => void vi.advanceTimersByTime(1))
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
    })

    it('opens the closed workspace the same way', async () => {
      const { user } = await renderTree()
      await user.click(item('Contracts').querySelector('[data-tree-chevron]') as HTMLElement)
      expect(item('Contracts')).toHaveAttribute('aria-expanded', 'false')
      vi.useFakeTimers()
      act(() => dnd.set('root'))
      act(() => void vi.advanceTimersByTime(700))
      expect(item('Contracts')).toHaveAttribute('aria-expanded', 'true')
    })

    it('does not open a folder the drag leaves in time, or one without subfolders', async () => {
      await renderTree()
      vi.useFakeTimers()
      act(() => dnd.set('f1'))
      act(() => void vi.advanceTimersByTime(600))
      act(() => dnd.set(null))
      act(() => void vi.advanceTimersByTime(1000))
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'false')
      act(() => dnd.set('f2'))
      act(() => void vi.advanceTimersByTime(1000))
      expect(item('Invoices')).not.toHaveAttribute('aria-expanded')
    })
  })

  describe('other workspaces', () => {
    it('lists the other workspaces as links, then "All workspaces"', async () => {
      await renderTree()
      const list = await screen.findByRole('list', { name: 'Other workspaces' })
      const links = within(list).getAllByRole('link')
      expect(links.map((l) => l.textContent)).toEqual(['Archive', 'Legal', 'All workspaces'])
      expect(links.map((l) => l.getAttribute('href'))).toEqual(['/workspaces/ws-2', '/workspaces/ws-3', '/workspaces'])
      expect(links[0]).toHaveClass('h-8', 'gap-2', 'px-2', 'text-sm', 'text-muted-foreground')
      expect(links[0].querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    })

    it('lists at most eight', async () => {
      api.getWorkspaces.mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ ...WORKSPACE, id: `x${i}`, name: `W${i}` })).concat(WORKSPACE))
      await renderTree()
      const list = await screen.findByRole('list', { name: 'Other workspaces' })
      expect(within(list).getAllByRole('link')).toHaveLength(9)
      expect(within(list).queryByText('W8')).not.toBeInTheDocument()
    })

    it('tells the caller when a link is followed, so a sheet closes', async () => {
      const onPicked = vi.fn()
      const { user } = await renderTree({}, { onPicked })
      await user.click(await screen.findByRole('link', { name: 'Archive' }))
      expect(onPicked).toHaveBeenCalledTimes(1)
    })

    it('keeps "All workspaces" while the others load or fail', async () => {
      api.getWorkspaces.mockRejectedValue(new Error('down'))
      await renderTree()
      expect(await screen.findByRole('link', { name: 'All workspaces' })).toBeInTheDocument()
      expect(screen.getAllByRole('link')).toHaveLength(1)
    })

    it('names a workspace as its text says, with its own direction', async () => {
      await renderTree()
      const name = (await screen.findByRole('link', { name: 'Archive' })).querySelector('span') as HTMLElement
      expect(name).toHaveAttribute('dir', 'auto')
      expect(name).toHaveClass('truncate')
    })
  })

  describe('loading and failing', () => {
    it('shows four skeleton rows of 32px under the workspace while the folders load', async () => {
      api.getFolders.mockReturnValue(new Promise(() => {}))
      await renderWithExplorer(<FolderTree />, { value: base })
      const rows = screen.getAllByTestId('folder-tree-skeleton')
      expect(rows).toHaveLength(4)
      for (const row of rows) expect(row.firstElementChild).toHaveClass('h-8')
      expect(screen.getByRole('tree')).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByRole('treeitem', { name: 'NDAs' })).not.toBeInTheDocument()
    })

    it('shows an error with Retry in place of the tree when the top-level list fails, and retries it', async () => {
      api.getFolders.mockRejectedValueOnce(new Error('down'))
      const { user } = await renderWithExplorer(<FolderTree />, { value: base })
      expect(await screen.findByText("Couldn't load the folders.")).toBeInTheDocument()
      expect(screen.queryByRole('tree')).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByRole('treeitem', { name: 'NDAs' })).toBeInTheDocument()
      // The list that failed, once more, and then the root folder it names.
      expect(api.getFolders.mock.calls.map((c) => c[1])).toEqual([undefined, undefined, 'root'])
    })

    it('shows the same error when the folders inside the root folder fail, and Retry asks for those', async () => {
      api.getFolders.mockImplementation(async (_ws: string, parent?: string) => {
        if (parent === 'root') throw new Error('down')
        return [ROOT, NDAS, INVOICES]
      })
      const { user } = await renderWithExplorer(<FolderTree />, { value: base })
      expect(await screen.findByText("Couldn't load the folders.")).toBeInTheDocument()
      serve()
      await user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByRole('treeitem', { name: 'NDAs' })).toBeInTheDocument()
    })

    it('keeps the folders it has when a refresh of them fails', async () => {
      await renderTree()
      api.getFolders.mockRejectedValue(new Error('down'))
      // Coming back to the tab refreshes what is stale.
      act(() => {
        focusManager.setFocused(false)
        focusManager.setFocused(true)
      })
      await waitFor(() => expect(api.getFolders).toHaveBeenCalledTimes(2))
      await act(async () => {})
      expect(screen.getByRole('treeitem', { name: 'NDAs' })).toBeInTheDocument()
      expect(screen.queryByText("Couldn't load the folders.")).not.toBeInTheDocument()
    })

    it('keeps the subfolders it has when a refresh of them fails, with no error row', async () => {
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('treeitem', { name: 'US' })
      api.getFolders.mockClear()
      api.getFolders.mockRejectedValue(new Error('down'))
      act(() => {
        focusManager.setFocused(false)
        focusManager.setFocused(true)
      })
      // The open folder's list is asked for again, fails, and the folders it had stay.
      await waitFor(() => expect(api.getFolders).toHaveBeenCalledWith('ws-1', 'f1', { suppressErrorToast: true }))
      await act(async () => {})
      expect(screen.getByRole('treeitem', { name: 'US' })).toBeInTheDocument()
      expect(screen.getByRole('treeitem', { name: 'UK' })).toBeInTheDocument()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      expect(screen.queryByText("Couldn't load the folders.")).not.toBeInTheDocument()
    })

    it('still offers the other workspaces when the folders failed', async () => {
      api.getFolders.mockRejectedValue(new Error('down'))
      await renderWithExplorer(<FolderTree />, { value: base })
      expect(await screen.findByRole('link', { name: 'Archive' })).toBeInTheDocument()
    })

    it('says so under a folder whose subfolders failed to load, and loads them again when it is opened again', async () => {
      api.getFolders.mockImplementation(async (_ws: string, parent?: string) => {
        if (parent === 'f1') throw new Error('down')
        return [ROOT, NDAS, INVOICES]
      })
      const { user } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      expect(await screen.findByText("Couldn't load the folders.")).toBeInTheDocument()
      expect(item('NDAs')).toHaveAttribute('aria-expanded', 'true')
      serve()
      await user.keyboard('{ArrowLeft}{ArrowRight}')
      expect(await screen.findByRole('treeitem', { name: 'US' })).toBeInTheDocument()
      expect(screen.queryByText("Couldn't load the folders.")).not.toBeInTheDocument()
    })
  })

  describe('accessibility', () => {
    it('has no violations in any mode, closed and open', async () => {
      await axeInModes(async (mode) => {
        const rendered = await renderWithExplorer(<FolderTree />, { mode, value: { ...base, search: { folder: 'f1a' }, data: { ...base.data, folder: US, ancestors: [NDAS] } } })
        await screen.findByRole('treeitem', { name: 'US' })
        await screen.findByRole('link', { name: 'Archive' })
        return rendered
      })
    })

    it('has none in Arabic', async () => {
      const { container } = await renderTree({}, { lang: 'ar' })
      await screen.findAllByRole('link')
      await expectNoAxeViolations(container)
    })

    it('has none while it loads or after it failed', async () => {
      api.getFolders.mockReturnValue(new Promise(() => {}))
      const loading = await renderWithExplorer(<FolderTree />, { value: base })
      await expectNoAxeViolations(loading.container)
      loading.unmount()
      api.getFolders.mockRejectedValue(new Error('down'))
      const failed = await renderWithExplorer(<FolderTree />, { value: base })
      await screen.findByText("Couldn't load the folders.")
      await expectNoAxeViolations(failed.container)
    })

    it('has none under a folder whose subfolders are loading, or failed', async () => {
      let fail!: (e: Error) => void
      const pending = new Promise<Folder[]>((_, reject) => (fail = reject))
      api.getFolders.mockImplementation((_ws: string, parent?: string) => (parent === 'f1' ? pending : Promise.resolve([ROOT, NDAS, INVOICES])))
      const { user, container } = await renderTree()
      await user.click(item('NDAs'))
      await user.keyboard('{ArrowRight}')
      expect(screen.getAllByTestId('folder-tree-skeleton')).toHaveLength(2)
      await expectNoAxeViolations(container)

      fail(new Error('down'))
      await screen.findByText("Couldn't load the folders.")
      await expectNoAxeViolations(container)
    })
  })
})
