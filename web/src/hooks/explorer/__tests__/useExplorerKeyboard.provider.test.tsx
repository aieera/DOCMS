import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useExplorer, type ExplorerContextValue } from '@/components/explorer/ExplorerProvider'
import { ItemContextMenu } from '@/components/explorer/ItemContextMenu'
import { makeDoc, makeFolder, renderExplorerPage } from '@/components/explorer/__tests__/harness'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import type { Document } from '@/types/api'

import { useExplorerKeyboard } from '../useExplorerKeyboard'

// The keyboard on the REAL provider: the selection, the history, the actions and `focusItem` are
// the real ones, so this is what the page's list region will do once it wires `onKeyDown`. The API
// modules are mocked; everything between them and the keys is real.

const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn(), moveDocument: vi.fn(), deleteDocument: vi.fn(), createNote: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({
  getWorkspace: vi.fn(),
  getFolders: vi.fn(),
  getFolder: vi.fn(),
  updateFolder: vi.fn(),
  deleteFolder: vi.fn(),
  createFolder: vi.fn(),
}))
const uploader = vi.hoisted(() => ({ uploadFiles: vi.fn(), useUpload: vi.fn() }))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), message: vi.fn() }))

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast }))

const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' })
const SUB = makeFolder({ id: 'sub', name: 'Sub' })
const DOCS: Document[] = ['a', 'b', 'c', 'd'].map((id) => makeDoc({ id, title: `${id}.pdf` }))

let ex: ExplorerContextValue
let alive: Document[]

/**
 * The list region the page will build: the keyboard on it, a roving tab stop and `setActive` on focus.
 * With `menus`, every row is a real `ItemContextMenu` trigger.
 */
function List({ columns = 1, menus = false }: { columns?: number; menus?: boolean }) {
  const value = useExplorer()
  useLayoutEffect(() => {
    ex = value
  })
  const { listRef, visibleItems, selection } = value
  const { onKeyDown } = useExplorerKeyboard({ columns })
  return (
    <div ref={listRef} tabIndex={-1} data-testid="list" onKeyDown={onKeyDown}>
      {visibleItems.map((item) => {
        const element = (
          <div
            key={item.key}
            data-testid={`row-${item.id}`}
            data-explorer-key={item.key}
            tabIndex={item.key === (selection.activeKey ?? visibleItems[0]?.key) ? 0 : -1}
            aria-selected={selection.selected.has(item.key)}
            onFocus={() => selection.setActive(item.key)}
          >
            {item.name}
          </div>
        )
        return menus ? (
          <ItemContextMenu key={item.key} item={item}>
            {element}
          </ItemContextMenu>
        ) : (
          element
        )
      })}
      <input id="explorer-search" aria-label="Search" />
    </div>
  )
}

const row = (id: string) => screen.getByTestId(`row-${id}`)
const selectedIds = () => [...ex.selection.selected].sort()

/** Lets what the last event queued (a query that settles, a state update) land inside `act`. */
const settle = () => act(async () => {})

async function mountList(url = '/workspaces/ws-1', ui = <List />) {
  const view = await renderExplorerPage(ui, { url })
  await waitFor(() => expect(ex?.data.isLoading).toBe(false))
  await waitFor(() => expect(ex.data.isFoldersLoading).toBe(false))
  await waitFor(() => expect(ex.data.isAncestorsLoading).toBe(false))
  await waitFor(() => expect(ex.data.folderSettled).toBe(true))
  await waitFor(() => expect(screen.getByTestId('row-a')).toBeInTheDocument())
  await settle()
  return view
}

beforeEach(() => {
  ex = undefined as never
  alive = [...DOCS]
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), uploader.uploadFiles, uploader.useUpload]) fn.mockReset()
  for (const fn of [...Object.values(notify), ...Object.values(toast)]) fn.mockReset()
  documentsApi.getDocuments.mockImplementation(async () => ({ documents: alive, pagination: { next_page_token: '' } }))
  documentsApi.deleteDocument.mockImplementation(async (id: string) => {
    alive = alive.filter((d) => d.id !== id)
  })
  workspacesApi.getWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Acme', document_count: 4, member_count: 1, created_at: '2026-01-01T00:00:00Z' })
  workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT]))
  workspacesApi.getFolder.mockImplementation(async (id: string) => ({ ...(id === 'sub' ? SUB : ROOT) }))
  uploader.useUpload.mockReturnValue({ uploadFiles: uploader.uploadFiles })
  useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
  useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.setState({ user: null })
})

describe('useExplorerKeyboard on the real provider', () => {
  it('walks the list: each arrow moves the selection and the focus, from where the last one left it', async () => {
    await mountList()
    act(() => row('a').focus())
    expect(ex.selection.activeKey).toBe('doc:a')

    fireEvent.keyDown(row('a'), { key: 'ArrowDown' })
    expect(selectedIds()).toEqual(['doc:b'])
    expect(row('b')).toHaveFocus()

    fireEvent.keyDown(row('b'), { key: 'ArrowDown' })
    expect(selectedIds()).toEqual(['doc:c'])
    expect(row('c')).toHaveFocus()

    fireEvent.keyDown(row('c'), { key: 'End' })
    expect(selectedIds()).toEqual(['doc:d'])
    expect(row('d')).toHaveFocus()

    fireEvent.keyDown(row('d'), { key: 'Home' })
    expect(selectedIds()).toEqual(['doc:a'])
    expect(row('a')).toHaveFocus()
    await settle()
  })

  it('Shift extends from the anchor, Ctrl moves the focus alone, Space with Ctrl toggles, Ctrl+A selects all, Escape clears', async () => {
    await mountList()
    act(() => row('a').focus())
    fireEvent.keyDown(row('a'), { key: 'ArrowDown' })
    fireEvent.keyDown(row('b'), { key: 'ArrowDown', shiftKey: true })
    fireEvent.keyDown(row('c'), { key: 'ArrowDown', shiftKey: true })
    expect(selectedIds()).toEqual(['doc:b', 'doc:c', 'doc:d'])
    fireEvent.keyDown(row('d'), { key: 'ArrowUp', shiftKey: true })
    expect(selectedIds()).toEqual(['doc:b', 'doc:c'])

    fireEvent.keyDown(row('c'), { key: 'ArrowUp', ctrlKey: true })
    expect(selectedIds()).toEqual(['doc:b', 'doc:c'])
    expect(ex.selection.activeKey).toBe('doc:b')
    expect(row('b')).toHaveFocus()

    fireEvent.keyDown(row('b'), { key: ' ', ctrlKey: true })
    expect(selectedIds()).toEqual(['doc:c'])

    fireEvent.keyDown(row('b'), { key: 'a', ctrlKey: true })
    expect(selectedIds()).toEqual(['doc:a', 'doc:b', 'doc:c', 'doc:d'])

    fireEvent.keyDown(row('b'), { key: 'Escape' })
    expect(selectedIds()).toEqual([])
    // Escape keeps the focus where it is.
    expect(ex.selection.activeKey).toBe('doc:b')
    await settle()
  })

  it('Space opens Quick look on the active file', async () => {
    const view = await mountList()
    act(() => row('b').focus())
    fireEvent.keyDown(row('b'), { key: ' ' })
    await waitFor(() => expect((view.router.state.location.search as { doc?: string }).doc).toBe('b'))
  })

  it('Enter opens a document in the viewer', async () => {
    const view = await mountList()
    act(() => row('b').focus())
    fireEvent.keyDown(row('b'), { key: 'Enter' })
    await waitFor(() => expect(view.router.state.location.pathname).toBe('/workspaces/ws-1/documents/b'))
  })

  it('Delete asks, and after the confirmation focus falls to the row that took the removed one\'s place', async () => {
    const { user } = await mountList()
    act(() => row('a').focus())
    fireEvent.keyDown(row('a'), { key: 'ArrowDown' })
    fireEvent.keyDown(row('b'), { key: 'Delete' })
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 item?' })
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(documentsApi.deleteDocument).toHaveBeenCalledWith('b', expect.anything()))
    await waitFor(() => expect(screen.queryByTestId('row-b')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(row('c')).toHaveFocus())
  })

  it('Delete with nothing selected asks nothing', async () => {
    await mountList()
    act(() => row('a').focus())
    fireEvent.keyDown(row('a'), { key: 'Delete' })
    await act(async () => {})
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await settle()
  })

  it('F2 asks to rename the one selected document', async () => {
    await mountList()
    act(() => row('a').focus())
    fireEvent.keyDown(row('a'), { key: 'ArrowDown' })
    fireEvent.keyDown(row('b'), { key: 'F2' })
    expect(await screen.findByRole('dialog', { name: /rename/i })).toBeInTheDocument()
    await settle()
  })

  it('Shift+Arrow after Tab into the list ranges from the row focus arrived on, not from the target', async () => {
    await mountList()
    // Tab only moves the active item: there is no anchor yet.
    act(() => row('a').focus())
    expect(ex.selection.activeKey).toBe('doc:a')
    expect(ex.selection.anchor).toBeNull()

    fireEvent.keyDown(row('a'), { key: 'ArrowDown', shiftKey: true })
    expect(selectedIds()).toEqual(['doc:a', 'doc:b'])
    fireEvent.keyDown(row('b'), { key: 'ArrowDown', shiftKey: true })
    expect(selectedIds()).toEqual(['doc:a', 'doc:b', 'doc:c'])
    fireEvent.keyDown(row('c'), { key: 'ArrowUp', shiftKey: true })
    expect(selectedIds()).toEqual(['doc:a', 'doc:b'])
    expect(ex.selection.anchor).toBe('doc:a')
    await settle()
  })

  it('keys pressed in a context menu opened from a row do nothing to the list: not delete, not up, not select all, not rename', async () => {
    workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT, SUB]))
    const view = await mountList('/workspaces/ws-1?folder=sub', <List menus />)
    act(() => row('a').focus())
    fireEvent.keyDown(row('a'), { key: 'ArrowDown' })
    expect(selectedIds()).toEqual(['doc:b'])
    await waitFor(() => expect(ex.history.canUp).toBe(true))
    const location = view.router.state.location.href

    fireEvent.contextMenu(row('b'))
    const menu = await screen.findByTestId('document-context-menu')
    // A portal: React bubbles its keys through the list's handler, but it is not in the list's DOM.
    expect(screen.getByTestId('list')).not.toContainElement(menu)
    const download = within(menu).getByRole('menuitem', { name: 'Download' })
    for (const [key, init] of [['Delete', {}], ['Backspace', {}], ['a', { ctrlKey: true }], ['F2', {}]] as const) {
      expect(fireEvent.keyDown(download, { key, ...init }), key).toBe(true)
    }
    await settle()

    // Delete would have asked, Ctrl+A selected everything, F2 asked for a name, Backspace left the folder.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(selectedIds()).toEqual(['doc:b'])
    expect(view.router.state.location.href).toBe(location)
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()

    // Space on an item is the menu's own (it activates the item); it is not Quick look.
    fireEvent.keyDown(within(menu).getByRole('menuitem', { name: 'Rename' }), { key: ' ' })
    await settle()
    expect((view.router.state.location.search as { doc?: string }).doc).toBeUndefined()
    expect(selectedIds()).toEqual(['doc:b'])
  })

  it('Backspace goes up out of a folder, and does nothing at the workspace root', async () => {
    workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT, SUB]))
    const view = await mountList('/workspaces/ws-1?folder=sub')
    act(() => row('a').focus())
    await waitFor(() => expect(ex.history.canUp).toBe(true))
    expect(fireEvent.keyDown(row('a'), { key: 'Backspace' })).toBe(false)
    await waitFor(() => expect((view.router.state.location.search as { folder?: string }).folder).toBeUndefined())
    await waitFor(() => expect(screen.getByTestId('row-a')).toBeInTheDocument())
    await waitFor(() => expect(ex.history.canUp).toBe(false))
    // At the root there is no above: the key goes nowhere.
    const before = view.router.state.location.href
    fireEvent.keyDown(row('a'), { key: 'Backspace' })
    await act(async () => {})
    expect(view.router.state.location.href).toBe(before)
  })
})
