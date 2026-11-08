import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { expectNoAxeViolations } from '@/test/axe'
import type { Folder, Workspace } from '@/types/api'
import arCommon from '../../../../public/locales/ar/common.json'

import { AddressBar, EXPLORER_SEARCH_ID, foldPath } from '../AddressBar'
import { renderWithExplorer, axeInModes, makeFolder, type DeepPartial } from './harness'
import type { ExplorerContextValue } from '../ExplorerProvider'

// The "Show folders" sheet holds the folder tree, which reads the folders and the workspaces.
const api = vi.hoisted(() => ({ getFolders: vi.fn(), getWorkspaces: vi.fn() }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...api }))

// Every crumb sits in a DroppableFolder: the spy shows which drop each one stands for.
const droppable = vi.hoisted(() => ({ calls: [] as { target: unknown }[] }))
vi.mock('../dnd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../dnd')>()
  return {
    ...actual,
    DroppableFolder: (props: Parameters<typeof actual.DroppableFolder>[0]) => {
      droppable.calls.push({ target: props.target })
      return actual.DroppableFolder(props)
    },
  }
})

// The names sit in an aria-label, so they are wrapped in a bidi isolate; a name is read without it.
const marks = /[⁦-⁩]/g
const bare = (s: string | null) => (s ?? '').replace(marks, '')

const WORKSPACE: Workspace = { id: 'ws-1', name: 'Contracts', document_count: 0, member_count: 1, created_at: '2026-01-01T09:00:00Z' }
const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' })
const CLIENTS = makeFolder({ id: 'f-clients', name: 'Clients', parent_folder_id: 'root' })
const ACME = makeFolder({ id: 'f-acme', name: 'Acme', parent_folder_id: 'f-clients' })
const FY26 = makeFolder({ id: 'f-fy26', name: 'FY26', parent_folder_id: 'f-acme' })
const NDAS = makeFolder({ id: 'f-nda', name: 'NDAs', parent_folder_id: 'f-fy26' })

/** The open folder NDAs under `ancestors`, the way the data hook delivers it (root folder dropped). */
function inNdas(ancestors: Folder[], over: DeepPartial<ExplorerContextValue> = {}): DeepPartial<ExplorerContextValue> {
  return {
    search: { folder: 'f-nda' },
    data: { workspace: WORKSPACE, folder: NDAS, ancestors, cwdId: 'f-nda', rootFolder: ROOT, ...over.data },
    history: { canUp: true, ...over.history },
    ...(over.view ? { view: over.view } : {}),
  }
}

const crumbs = () => within(screen.getByRole('navigation', { name: 'Folder path' }))

afterEach(() => {
  droppable.calls.length = 0
})

const TOP_LEVEL = [ROOT, makeFolder({ id: 'f-top', name: 'Invoices', parent_folder_id: undefined })]
const OTHER_WORKSPACE: Workspace = { ...WORKSPACE, id: 'ws-2', name: 'Archive' }

describe('foldPath', () => {
  it('keeps the first segment and the last two of a long path, and folds the middle', () => {
    expect(foldPath(['r', 'a', 'b', 'c', 'd'])).toEqual({ head: 'r', hidden: ['a', 'b'], tail: ['c', 'd'] })
    expect(foldPath(['r', 'a', 'b', 'c', 'd', 'e'])).toEqual({ head: 'r', hidden: ['a', 'b', 'c'], tail: ['d', 'e'] })
  })

  it('folds nothing up to four segments', () => {
    expect(foldPath(['r', 'a', 'b', 'c'])).toEqual({ head: 'r', hidden: [], tail: ['a', 'b', 'c'] })
    expect(foldPath(['r', 'a'])).toEqual({ head: 'r', hidden: [], tail: ['a'] })
    expect(foldPath(['r'])).toEqual({ head: 'r', hidden: [], tail: [] })
  })
})

describe('AddressBar', () => {
  it('has the search field\'s id the provider falls back to', () => {
    expect(EXPLORER_SEARCH_ID).toBe('explorer-search')
  })

  describe('Back, Forward and Up', () => {
    it('are named buttons, unavailable (aria-disabled, never the disabled attribute) by what the history can do', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([], { history: { canBack: false, canForward: true, canUp: false } }) })
      const unavailable = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
      expect(unavailable('Back')).toBe(true)
      expect(unavailable('Forward')).toBe(false)
      expect(unavailable('Up one folder')).toBe(true)
      for (const name of ['Back', 'Forward', 'Up one folder']) expect(screen.getByRole('button', { name })).toBeEnabled()
    })

    it('ignore activation while unavailable, and keep the focus ring and the dim look', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, { value: inNdas([], { history: { canBack: false, canForward: false, canUp: false } }) })
      for (const name of ['Back', 'Forward', 'Up one folder']) {
        const button = screen.getByRole('button', { name })
        await user.click(button)
        expect(button).toHaveClass('aria-disabled:opacity-50', 'aria-disabled:cursor-not-allowed', 'focus-visible:ring-1')
        // Focusable, so a focused button that has just become unavailable keeps focus.
        act(() => button.focus())
        expect(button).toHaveFocus()
        await user.keyboard('{Enter}')
      }
      expect(value.history.back).not.toHaveBeenCalled()
      expect(value.history.forward).not.toHaveBeenCalled()
      expect(value.history.up).not.toHaveBeenCalled()
    })

    it('call the history', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, {
        value: inNdas([], { history: { canBack: true, canForward: true, canUp: true } }),
      })
      await user.click(screen.getByRole('button', { name: 'Back' }))
      await user.click(screen.getByRole('button', { name: 'Forward' }))
      await user.click(screen.getByRole('button', { name: 'Up one folder' }))
      expect(value.history.back).toHaveBeenCalledTimes(1)
      expect(value.history.forward).toHaveBeenCalledTimes(1)
      expect(value.history.up).toHaveBeenCalledTimes(1)
    })

    it('are 32px ghost buttons with 8px corners', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      for (const name of ['Back', 'Forward', 'Up one folder']) {
        expect(screen.getByRole('button', { name })).toHaveClass('h-8', 'w-8', 'rounded-lg')
      }
    })

    it('show their name as a tooltip', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { value: inNdas([], { history: { canForward: true } }) })
      await user.hover(screen.getByRole('button', { name: 'Forward' }))
      expect(await screen.findByRole('tooltip', { name: 'Forward' })).toBeInTheDocument()
    })

    it('Up waits for the ancestors even when the history says it can go', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([], { data: { isAncestorsLoading: true } }) })
      expect(screen.getByRole('button', { name: 'Up one folder' })).toHaveAttribute('aria-disabled', 'true')
    })

    it('mirror Back and Forward in Arabic, and never Up', async () => {
      await renderWithExplorer(<AddressBar />, { lang: 'ar', value: inNdas([ACME], { history: { canBack: true, canForward: true } }) })
      const icon = (name: string) => screen.getByRole('button', { name }).querySelector('svg')
      expect(icon(arCommon.explorer.nav.back)).toHaveClass('-scale-x-100')
      expect(icon(arCommon.explorer.nav.forward)).toHaveClass('-scale-x-100')
      expect(icon(arCommon.explorer.nav.up)).not.toHaveClass('-scale-x-100')
    })

    it('keep Back and Forward as they are in English', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      expect(screen.getByRole('button', { name: 'Back' }).querySelector('svg')).not.toHaveClass('-scale-x-100')
    })
  })

  describe('the path', () => {
    it('is a navigation landmark of the workspace, the ancestors and the open folder', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME]) })
      const path = screen.getByRole('navigation', { name: 'Folder path' })
      expect(within(path).getAllByRole('button').map((b) => b.textContent)).toEqual(['Contracts', 'Clients', 'Acme'])
      expect(path).toHaveTextContent('NDAs')
    })

    it('marks the open folder as the current location, and it is not a button', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS]) })
      const current = crumbs().getByText('NDAs')
      expect(current).toHaveAttribute('aria-current', 'location')
      expect(current).toHaveAttribute('dir', 'auto')
      expect(current).toHaveClass('truncate', 'font-medium')
      expect(current.closest('button')).toBeNull()
      expect(document.querySelectorAll('[aria-current="location"]')).toHaveLength(1)
    })

    it('opens the workspace root from its crumb', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS]) })
      await user.click(crumbs().getByRole('button', { name: 'Contracts' }))
      expect(value.history.go).toHaveBeenCalledWith(null)
    })

    it('opens an ancestor from its crumb', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME]) })
      await user.click(crumbs().getByRole('button', { name: 'Acme' }))
      expect(value.history.go).toHaveBeenCalledWith('f-acme')
    })

    it('at the workspace root, is the workspace alone, as the current location', async () => {
      await renderWithExplorer(<AddressBar />, {
        value: { search: {}, data: { workspace: WORKSPACE, rootFolder: ROOT, folder: undefined } },
      })
      expect(crumbs().queryAllByRole('button')).toHaveLength(0)
      expect(crumbs().getByText('Contracts')).toHaveAttribute('aria-current', 'location')
    })

    it('puts every crumb but the last in a drop target', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME]) })
      for (const name of ['Contracts', 'Clients', 'Acme']) {
        expect(crumbs().getByRole('button', { name }).closest('[data-drop-target]')).not.toBeNull()
      }
      expect(crumbs().getByText('NDAs').closest('[data-drop-target]')).toBeNull()
      expect(document.querySelectorAll('[data-drop-target]')).toHaveLength(3)
    })

    it('makes the root crumb a drop into the root FOLDER, and the others drops into their folders', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME]) })
      const targets = new Set(droppable.calls.map((c) => JSON.stringify(c.target)))
      expect(targets).toEqual(
        new Set([
          JSON.stringify({ root: true, folderId: 'root' }),
          JSON.stringify({ folderId: 'f-clients' }),
          JSON.stringify({ folderId: 'f-acme' }),
        ]),
      )
    })

    it('separates the steps with chevrons that are hidden from assistive tech and mirror in RTL', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS]) })
      const chevrons = screen.getByRole('navigation', { name: 'Folder path' }).querySelectorAll('svg.lucide-chevron-right')
      expect(chevrons).toHaveLength(2)
      for (const c of chevrons) {
        expect(c).toHaveAttribute('aria-hidden', 'true')
        expect(c).toHaveClass('rtl:-scale-x-100')
      }
    })

    it('is a 36px field with the folder icon in front', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      const path = screen.getByRole('navigation', { name: 'Folder path' })
      expect(path).toHaveClass('h-9', 'flex-1', 'min-w-0', 'rounded-lg', 'border', 'border-input', 'bg-outline-bg', 'ps-2.5', 'pe-1', 'shadow-xs')
      expect(path.querySelector('svg.lucide-folder')).toHaveClass('me-1', 'text-muted-foreground')
    })

    it('gives a crumb its full name as a title, since the field cuts a long one', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS]) })
      expect(crumbs().getByRole('button', { name: 'Clients' })).toHaveAttribute('title', '\u2068Clients\u2069')
      expect(crumbs().getByRole('button', { name: 'Contracts' })).toHaveAttribute('title', '\u2068Contracts\u2069')
      expect(crumbs().getByText('NDAs')).toHaveAttribute('title', '\u2068NDAs\u2069')
    })

    it('puts the workspace crumb in no drop target while its root folder is unknown', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, {
        value: { ...inNdas([CLIENTS]), data: { ...inNdas([CLIENTS]).data, rootFolder: undefined } },
      })
      const root = crumbs().getByRole('button', { name: 'Contracts' })
      expect(root.closest('[data-drop-target]')).toBeNull()
      expect(droppable.calls.map((c) => c.target)).not.toContainEqual(expect.objectContaining({ root: true }))
      // The others still take drops, and the root crumb still navigates.
      expect(crumbs().getByRole('button', { name: 'Clients' }).closest('[data-drop-target]')).not.toBeNull()
      await user.click(root)
      expect(value.history.go).toHaveBeenCalledWith(null)
    })

    it('shows the open folder alone while the folders or the ancestors load', async () => {
      for (const loading of [{ isFoldersLoading: true }, { isAncestorsLoading: true }]) {
        const { unmount } = await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME], { data: loading }) })
        expect(crumbs().queryAllByRole('button')).toHaveLength(0)
        expect(crumbs().getByText('NDAs')).toHaveAttribute('aria-current', 'location')
        expect(crumbs().queryByText('Clients')).not.toBeInTheDocument()
        unmount()
      }
    })

    it('keeps the workspace as a way out when the folder cannot be opened', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, {
        value: { search: { folder: 'gone' }, data: { workspace: WORKSPACE, rootFolder: ROOT, folder: undefined, folderFailure: 'forbidden' } },
      })
      await user.click(crumbs().getByRole('button', { name: 'Contracts' }))
      expect(value.history.go).toHaveBeenCalledWith(null)
      expect(crumbs().getByText('—')).toHaveAttribute('aria-current', 'location')
    })

    it('names the workspace "Files" until its name has loaded', async () => {
      await renderWithExplorer(<AddressBar />, { value: { search: {}, data: { workspace: undefined } } })
      expect(crumbs().getByText('Files')).toHaveAttribute('aria-current', 'location')
    })
  })

  describe('a long path', () => {
    const LONG = [CLIENTS, ACME, FY26]

    it('keeps the workspace and the last two, and folds the rest into a menu', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas(LONG) })
      expect(crumbs().getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
        'Contracts',
        'Show hidden folders in the path',
        'FY26',
      ])
      expect(crumbs().getByText('NDAs')).toHaveAttribute('aria-current', 'location')
      expect(crumbs().queryByText('Clients')).not.toBeInTheDocument()
    })

    it('lists the hidden folders, and picking one opens it', async () => {
      const { value, user } = await renderWithExplorer(<AddressBar />, { value: inNdas(LONG) })
      await user.click(screen.getByRole('button', { name: 'Show hidden folders in the path' }))
      const items = screen.getAllByRole('menuitem')
      expect(items.map((i) => bare(i.textContent))).toEqual(['Clients', 'Acme'])
      await user.click(items[1])
      expect(value.history.go).toHaveBeenCalledWith('f-acme')
    })

    it('does not fold four segments', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS, ACME]) })
      expect(screen.queryByRole('button', { name: 'Show hidden folders in the path' })).not.toBeInTheDocument()
    })
  })

  describe('the search', () => {
    it('is a searchbox named after the open folder, with its id and the same text as placeholder', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      const box = screen.getByRole('searchbox')
      expect(bare(box.getAttribute('placeholder'))).toBe('Search NDAs')
      expect(screen.getByRole('searchbox', { name: 'Search ⁨NDAs⁩' })).toBe(box)
      expect(box).toHaveAttribute('id', 'explorer-search')
      expect(document.querySelectorAll('#explorer-search')).toHaveLength(1)
    })

    it('searches the workspace at the root', async () => {
      await renderWithExplorer(<AddressBar />, { value: { search: {}, data: { workspace: WORKSPACE, folder: undefined } } })
      expect(screen.getByRole('searchbox', { name: 'Search ⁨Contracts⁩' })).toBeInTheDocument()
    })

    it('shows the query in the URL', async () => {
      await renderWithExplorer(<AddressBar />, { value: { ...inNdas([]), search: { folder: 'f-nda', q: 'nda' } } })
      expect(screen.getByRole('searchbox')).toHaveValue('nda')
    })

    it('sends what is typed to the view 300 ms after the last key', async () => {
      vi.useFakeTimers()
      try {
        const { value } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'q' } })
        expect(value.view.setQuery).not.toHaveBeenCalled()
        act(() => void vi.advanceTimersByTime(299))
        expect(value.view.setQuery).not.toHaveBeenCalled()
        act(() => void vi.advanceTimersByTime(1))
        expect(value.view.setQuery).toHaveBeenCalledExactlyOnceWith('q')
      } finally {
        vi.useRealTimers()
      }
    })

    it('is one element that takes its own row from 800px down, without the width cap', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      const root = screen.getByTestId('search-input')
      const wrapper = root.parentElement as HTMLElement
      expect(wrapper).toHaveClass('w-[260px]', 'flex-none', 'max-[800px]:order-last', 'max-[800px]:w-full', 'max-[800px]:max-w-none')
      // The padding is on the outer box: on the field's own root it would shift the icon off centre.
      expect(wrapper).toHaveClass('max-[800px]:pb-2')
      expect(root.className).not.toMatch(/\bp[by]?-/)
      expect(root).toHaveClass('max-[800px]:max-w-none')
      expect(wrapper.parentElement).toHaveClass('flex', 'min-h-[52px]', 'flex-wrap', 'items-center', 'gap-2', 'border-b', 'px-3')
    })
  })

  describe('Show folders', () => {
    beforeEach(() => {
      api.getFolders.mockResolvedValue(TOP_LEVEL)
      api.getWorkspaces.mockResolvedValue([WORKSPACE, OTHER_WORKSPACE])
    })

    const trigger = () => screen.getByRole('button', { name: 'Show folders' })

    it('is the first control of the bar: a 32px ghost icon button that is gone from 1281px up', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([CLIENTS]) })
      expect(screen.getAllByRole('button')[0]).toBe(trigger())
      expect(trigger()).toHaveClass('min-[1281px]:hidden', 'h-8', 'w-8', 'rounded-lg')
      expect(trigger().querySelector('svg.lucide-folder-tree')).toHaveAttribute('aria-hidden', 'true')
      expect(trigger()).toHaveAttribute('aria-haspopup', 'dialog')
      expect(trigger()).toHaveAttribute('aria-expanded', 'false')
    })

    it('shows its name as a tooltip', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.hover(trigger())
      expect(await screen.findByRole('tooltip', { name: 'Show folders' })).toBeInTheDocument()
    })

    it('loads nothing until it is opened', async () => {
      await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(api.getFolders).not.toHaveBeenCalled()
    })

    it('opens the folder tree in a dialog named "Folders" on the start side, 300px wide', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      const dialog = await screen.findByRole('dialog', { name: 'Folders' })
      expect(dialog).toHaveClass('start-0', 'border-e')
      expect(dialog.style.width).toBe('300px')
      expect(within(dialog).getByRole('tree')).toBeInTheDocument()
      expect(await within(dialog).findByRole('treeitem', { name: 'Invoices' })).toBeInTheDocument()
      expect(within(dialog).getByRole('link', { name: 'Archive' })).toBeInTheDocument()
      // The title is for assistive technology; the tree's own landmark is the same word.
      expect(within(dialog).getByText('Folders', { selector: 'h2' })).toHaveClass('sr-only')
    })

    it('opens a folder with Enter, closes, and gives focus back to the button', async () => {
      const { user, value } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      const dialog = await screen.findByRole('dialog', { name: 'Folders' })
      const invoices = await within(dialog).findByRole('treeitem', { name: 'Invoices' })
      await user.click(invoices)
      await user.keyboard('{Enter}')
      expect(value.history.go).toHaveBeenCalledWith('f-top')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(trigger()).toHaveFocus()
    })

    it('closes on a click on a folder, and on a link to another workspace', async () => {
      const { user, value } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      await user.click(await screen.findByText('Invoices'))
      expect(value.history.go).toHaveBeenCalledWith('f-top')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

      await user.click(trigger())
      await user.click(await screen.findByRole('link', { name: 'Archive' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('closes with Escape and gives focus back to the button', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      await screen.findByRole('dialog', { name: 'Folders' })
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(trigger()).toHaveFocus()
    })

    it('closes for the keys that go up a folder too, and gives focus back to the button', async () => {
      const { user, value } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      await user.click(await screen.findByRole('treeitem', { name: 'Invoices' }))
      await user.keyboard('{Backspace}')
      expect(value.history.up).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(trigger()).toHaveFocus()

      await user.click(trigger())
      await user.click(await screen.findByRole('treeitem', { name: 'Invoices' }))
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(value.history.up).toHaveBeenCalledTimes(2)
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('stays open for keys that only move focus in the tree', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { value: inNdas([]) })
      await user.click(trigger())
      await user.click(await screen.findByRole('treeitem', { name: 'Invoices' }))
      await user.keyboard('{ArrowUp}{ArrowDown}')
      expect(screen.getByRole('dialog', { name: 'Folders' })).toBeInTheDocument()
    })

    it('has no accessibility violations with the sheet open', async () => {
      // The sheet renders in a portal on <body>, outside the container: the scan covers the body.
      await axeInModes(async (mode) => {
        const rendered = await renderWithExplorer(<AddressBar />, { mode, value: inNdas([CLIENTS]) })
        await rendered.user.click(trigger())
        const dialog = await screen.findByRole('dialog', { name: 'Folders' })
        await within(dialog).findByRole('treeitem', { name: 'Invoices' })
        await within(dialog).findByRole('link', { name: 'Archive' })
        return { container: document.body, unmount: rendered.unmount }
      })
    })

    it('has none in Arabic', async () => {
      const { user } = await renderWithExplorer(<AddressBar />, { lang: 'ar', value: inNdas([CLIENTS]) })
      await user.click(screen.getByRole('button', { name: arCommon.explorer.nav.folders }))
      const dialog = await screen.findByRole('dialog', { name: arCommon.explorer.tree.folders })
      await within(dialog).findByRole('treeitem', { name: 'Invoices' })
      await within(dialog).findByRole('link', { name: 'Archive' })
      await expectNoAxeViolations(document.body)
    })
  })

  it('has no accessibility violations', async () => {
    await axeInModes((mode) => renderWithExplorer(<AddressBar />, { mode, value: inNdas([CLIENTS, ACME, FY26], { history: { canBack: true, canForward: true } }) }))
  })

  it('has none at the root, or in Arabic', async () => {
    await axeInModes((mode) => renderWithExplorer(<AddressBar />, { mode, value: { search: {}, data: { workspace: WORKSPACE, folder: undefined } } }))
    const { container } = await renderWithExplorer(<AddressBar />, { lang: 'ar', value: inNdas([CLIENTS]) })
    await expectNoAxeViolations(container)
  })
})
