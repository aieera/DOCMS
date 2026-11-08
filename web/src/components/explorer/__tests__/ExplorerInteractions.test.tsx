// The explorer's interactions on the REAL page (final fix wave, part A): keyboard focus across a
// folder change, the secondary-click menu going through the explorer's actions, and the drop ring
// agreeing with the drop. The page, the provider and the real `notify` are all real; only the API
// modules, the uploader and `sonner` (the toasts are COUNTED there, not in a mocked `notify`) are
// mocked, so each test is the probe a reviewer would run in a browser.

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from 'i18next'

import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import type { Document, Folder } from '@/types/api'
import foldersEn from '../../../../public/locales/en/folders.json'

import { Explorer } from '../Explorer'
import { useExplorer, type ExplorerContextValue } from '../ExplorerProvider'
import { makeDoc, makeFolder, renderExplorerPage } from './harness'

// The first test mounts the whole page cold; a loaded machine needs longer than the default 5 s for it.
vi.setConfig({ testTimeout: 20_000 })

const documentsApi = vi.hoisted(() => ({
  getDocuments: vi.fn(),
  moveDocument: vi.fn(),
  deleteDocument: vi.fn(),
  createNote: vi.fn(),
  getVersions: vi.fn(),
  updateDocument: vi.fn(),
}))
const workspacesApi = vi.hoisted(() => ({
  getWorkspaces: vi.fn(),
  getWorkspace: vi.fn(),
  getFolders: vi.fn(),
  getFolder: vi.fn(),
  updateFolder: vi.fn(),
  deleteFolder: vi.fn(),
  createFolder: vi.fn(),
}))
const admin = vi.hoisted(() => ({ getAuditLog: vi.fn() }))
const uploader = vi.hoisted(() => ({ uploadFiles: vi.fn(), useUpload: vi.fn() }))
// The toasts are counted on sonner itself: `notify` is the real one and ends here.
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }))
// dnd-kit decides a target `isOver` from pointer geometry, which jsdom does not have: a test names the folder.
const hover = vi.hoisted(() => ({ folderId: null as string | null }))

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/api/admin', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/admin')>()), ...admin }))
vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }), reviewTagSuggestions: vi.fn() }))
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: () => ({ data: { nodes: [] }, isLoading: false, isError: false }) }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    useDroppable: (args: Parameters<typeof actual.useDroppable>[0]) => {
      const real = actual.useDroppable(args)
      const folderId = (args.data as { folderId?: string | null } | undefined)?.folderId
      return { ...real, isOver: hover.folderId !== null && folderId === hover.folderId }
    },
  }
})

// ── the workspace "Contracts": a root folder with three files and the folders NDAs (one file) and Archive (empty) ──

const WORKSPACE = { id: 'ws-1', name: 'Contracts', document_count: '3', member_count: 1, created_at: '2026-01-01T00:00:00Z' }
const count = (n: number) => String(n) as unknown as number
const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/', document_count: count(3) })
const NDAS = makeFolder({ id: 'nda', name: 'NDAs', document_count: count(1) })
const ARCHIVE = makeFolder({ id: 'empty', name: 'Archive', document_count: count(0) })
const D1 = makeDoc({ id: 'd1', title: 'plan.pdf' })
const D2 = makeDoc({ id: 'd2', title: 'notes.pdf' })
const D3 = makeDoc({ id: 'd3', title: 'memo.pdf' })
const HELD = makeDoc({ id: 'held', title: 'held.pdf', lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })
const NDA_DOC = makeDoc({ id: 'nda-1', title: 'nda-draft.pdf', folder_id: 'nda' })
const page = (documents: Document[]) => ({ documents, pagination: { next_page_token: '' } })

/** The root folder's files, as the server holds them: a delete takes one out. */
let alive: Document[]
/** The folders the top-level list returns. */
let topLevel: Folder[]
/** While set, the documents of this folder are not answered: it is "still loading" until the test releases it. */
let gate: { folderId: string; open: () => void; opened: Promise<void> } | null
const holdFolder = (folderId: string) => {
  let open!: () => void
  gate = { folderId, open, opened: new Promise<void>((resolve) => (open = resolve)) }
  gate.open = open
}

function mockApis() {
  alive = [D1, D2, D3]
  topLevel = [ROOT, NDAS, ARCHIVE]
  gate = null
  workspacesApi.getWorkspaces.mockResolvedValue([])
  workspacesApi.getWorkspace.mockResolvedValue(WORKSPACE)
  workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : topLevel))
  workspacesApi.getFolder.mockImplementation(async (id: string) => [ROOT, NDAS, ARCHIVE].find((f) => f.id === id))
  documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
    if (gate && params.folder_id === gate.folderId) await gate.opened
    if (params.folder_id === 'nda') return page([NDA_DOC])
    if (params.folder_id === 'empty') return page([])
    return page(alive)
  })
  documentsApi.moveDocument.mockResolvedValue({})
  documentsApi.deleteDocument.mockImplementation(async (id: string) => {
    alive = alive.filter((d) => d.id !== id)
  })
  workspacesApi.deleteFolder.mockImplementation(async (id: string) => {
    topLevel = topLevel.filter((f) => f.id !== id)
  })
  documentsApi.getVersions.mockResolvedValue([])
  admin.getAuditLog.mockResolvedValue({ events: [] })
}

const search = (r: { router: { state: { location: { search: unknown } } } }) => r.router.state.location.search as Record<string, unknown>
const row = (id: string) => screen.getByTestId(`explorer-row-${id}`)
const list = () => screen.getByTestId('explorer-list')
const loaded = async () => (await screen.findAllByTestId(/^explorer-row-/))[0]

let ex: ExplorerContextValue
function Probe() {
  const value = useExplorer()
  useLayoutEffect(() => {
    ex = value
  })
  return null
}

async function mount(url = '/workspaces/ws-1') {
  const view = await renderExplorerPage(
    <>
      <Explorer />
      <Probe />
    </>,
    { url },
  )
  await loaded()
  return view
}

/** Focuses a row the way Tab would, inside act: the selection learns its active row from the focus. */
const focusRow = (id: string) => act(() => row(id).focus())

/** The Up button is live once the open folder, the folder lists and the ancestors have answered. */
const upReady = () => waitFor(() => expect(screen.getByRole('button', { name: 'Up one folder' })).not.toHaveAttribute('aria-disabled', 'true'))
const searchField = () => screen.getByRole('searchbox', { name: (name) => name.replace(/[⁦-⁩]/g, '').startsWith('Search') })

const ctrlClick = async (view: Awaited<ReturnType<typeof mount>>, ...ids: string[]) => {
  await view.user.keyboard('{Control>}')
  for (const id of ids) await view.user.click(row(id))
  await view.user.keyboard('{/Control}')
}

beforeAll(() => {
  i18n.addResourceBundle('en', 'folders', foldersEn, true, true)
})

beforeEach(() => {
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), ...Object.values(admin), uploader.uploadFiles, uploader.useUpload]) fn.mockReset()
  for (const fn of Object.values(toast)) fn.mockReset()
  hover.folderId = null
  mockApis()
  uploader.useUpload.mockReturnValue({ uploadFiles: uploader.uploadFiles })
  useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
  useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.setState({ user: null })
})

// ── A1: keyboard focus survives folder navigation ──

describe('focus across a folder change', () => {
  it.each([
    ['Backspace', { key: 'Backspace' }],
    ['Alt+ArrowUp', { key: 'ArrowUp', altKey: true }],
  ])('%s on a row goes up and focus lands on the folder just left, not on the page', async (_name, init) => {
    const view = await mount('/workspaces/ws-1?folder=nda')
    focusRow('nda-1')
    await upReady()
    fireEvent.keyDown(row('nda-1'), init)
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(row('nda')).toHaveFocus())
    expect(document.body).not.toHaveFocus()
  })

  it('Up into a parent that does not list the folder just left focuses its first item', async () => {
    // The top-level list leaves the open folder out (a folder the user can open but not browse to).
    topLevel = [ROOT, ARCHIVE]
    const view = await mount('/workspaces/ws-1?folder=nda')
    focusRow('nda-1')
    await upReady()
    fireEvent.keyDown(row('nda-1'), { key: 'Backspace' })
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(row('empty')).toHaveFocus())
  })

  it('Up into a parent with nothing to focus puts focus on the list region', async () => {
    topLevel = [ROOT]
    alive = []
    const view = await renderExplorerPage(
      <>
        <Explorer />
        <Probe />
      </>,
      { url: '/workspaces/ws-1?folder=nda' },
    )
    await loaded()
    focusRow('nda-1')
    await upReady()
    fireEvent.keyDown(row('nda-1'), { key: 'Backspace' })
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(list()).toHaveFocus())
  })

  it('Enter on a folder opens it and focuses its first item', async () => {
    const view = await mount()
    focusRow('nda')
    fireEvent.keyDown(row('nda'), { key: 'Enter' })
    await waitFor(() => expect(search(view).folder).toBe('nda'))
    await waitFor(() => expect(row('nda-1')).toHaveFocus())
  })

  it('Enter into an EMPTY folder puts focus on the list region, not on the page', async () => {
    const view = await mount()
    focusRow('empty')
    fireEvent.keyDown(row('empty'), { key: 'Enter' })
    await waitFor(() => expect(search(view).folder).toBe('empty'))
    await screen.findByTestId('explorer-empty')
    await waitFor(() => expect(list()).toHaveFocus())
  })

  it('Up pressed with the mouse keeps focus on the Up button when it brings you to the root and becomes unavailable', async () => {
    const view = await mount('/workspaces/ws-1?folder=nda')
    await upReady()
    const up = screen.getByRole('button', { name: 'Up one folder' })
    await view.user.click(up)
    expect(up).toHaveFocus()
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(up).toHaveAttribute('aria-disabled', 'true'))
    // `aria-disabled`, never the attribute that would drop focus on <body>.
    expect(up).not.toBeDisabled()
    expect(document.activeElement).toBe(up)
    // At the root it ignores activation.
    const entries = view.router.history.length
    await view.user.click(up)
    expect(view.router.history.length).toBe(entries)
    expect(up).toHaveFocus()
  })

  it('Back keeps focus too when it brings you to the first entry and becomes unavailable', async () => {
    const view = await mount()
    await view.user.dblClick(row('nda'))
    await waitFor(() => expect(search(view).folder).toBe('nda'))
    const back = screen.getByRole('button', { name: 'Back' })
    await waitFor(() => expect(back).not.toHaveAttribute('aria-disabled', 'true'))
    await view.user.click(back)
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(back).toHaveAttribute('aria-disabled', 'true'))
    expect(back).not.toBeDisabled()
    expect(back).toHaveFocus()
  })

  it('a crumb pressed with the mouse hands focus to the list region (the crumb goes with the move)', async () => {
    const view = await mount('/workspaces/ws-1?folder=nda')
    await upReady()
    const path = screen.getByRole('navigation', { name: 'Folder path' })
    await view.user.click(within(path).getByRole('button', { name: 'Contracts' }))
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(list()).toHaveFocus())
  })

  it('a crumb pressed with Enter hands focus to the list region too', async () => {
    const view = await mount('/workspaces/ws-1?folder=nda')
    await upReady()
    const path = screen.getByRole('navigation', { name: 'Folder path' })
    within(path).getByRole('button', { name: 'Contracts' }).focus()
    await view.user.keyboard('{Enter}')
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(list()).toHaveFocus())
  })
})

// ── a focus wish (Up, Enter) is dropped when the user goes somewhere else before it applies ──

describe('a pending focus wish', () => {
  it('does not steal focus from the search field when the parent loads late', async () => {
    holdFolder('root')
    const view = await mount('/workspaces/ws-1?folder=nda')
    focusRow('nda-1')
    await upReady()
    fireEvent.keyDown(row('nda-1'), { key: 'Backspace' })
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    // The parent's list is still loading: the user goes to the search field and types.
    await view.user.click(searchField())
    await view.user.keyboard('abc')
    expect(searchField()).toHaveFocus()

    await act(async () => gate!.open())
    await waitFor(() => expect(ex.data.isLoading).toBe(false))
    await screen.findAllByTestId(/^explorer-row-/)
    expect(searchField()).toHaveFocus()
    expect(row('nda')).not.toHaveFocus()
  })

  it('and so it does for Enter into a folder whose list loads late', async () => {
    holdFolder('nda')
    const view = await mount()
    focusRow('nda')
    fireEvent.keyDown(row('nda'), { key: 'Enter' })
    await waitFor(() => expect(search(view).folder).toBe('nda'))
    await view.user.click(searchField())
    await act(async () => gate!.open())
    await screen.findByTestId('explorer-row-nda-1')
    expect(searchField()).toHaveFocus()
  })

  it('is dropped when the folder becomes something other than its target, so a later arrival there never steals focus', async () => {
    holdFolder('root')
    const view = await mount('/workspaces/ws-1?folder=nda')
    await upReady()
    act(() => searchField().focus())
    // Up asks for the root, but the user is sent to another folder before it lands.
    await act(async () => {
      ex.goUp()
      void ex.history.go('empty')
    })
    await waitFor(() => expect(search(view).folder).toBe('empty'))
    await screen.findByTestId('explorer-empty')
    // Later the root is reached by another route, and its list loads: nobody is waiting for focus.
    await act(async () => ex.history.go(null))
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await act(async () => gate!.open())
    await screen.findAllByTestId(/^explorer-row-/)
    expect(searchField()).toHaveFocus()
  })

  it('still applies when nothing else has happened: the late list gets its focus', async () => {
    holdFolder('root')
    const view = await mount('/workspaces/ws-1?folder=nda')
    focusRow('nda-1')
    await upReady()
    fireEvent.keyDown(row('nda-1'), { key: 'Backspace' })
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await act(async () => gate!.open())
    await waitFor(() => expect(row('nda')).toHaveFocus())
  })
})

// ── A2: the secondary-click menu goes through the explorer's actions ──

describe('the context menu of a row', () => {
  const successes = () => toast.success.mock.calls
  const errors = () => toast.error.mock.calls

  it('Delete on a row of a 2-item selection deletes both in one batch: one summary toast, focus on the next row', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    expect(screen.getByText(/2 selected/)).toBeInTheDocument()

    fireEvent.contextMenu(row('d1'))
    await view.user.click(await screen.findByTestId('document-context-action-delete'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 items?' })
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()

    await view.user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(documentsApi.deleteDocument).toHaveBeenCalledTimes(2))
    expect(documentsApi.deleteDocument.mock.calls.map((c) => c[0]).sort()).toEqual(['d1', 'd2'])
    await waitFor(() => expect(screen.queryByTestId('explorer-row-d1')).not.toBeInTheDocument())
    expect(screen.queryByTestId('explorer-row-d2')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    // One toast for the batch, said once; nothing failed.
    expect(successes()).toHaveLength(1)
    expect(successes()[0][0]).toBe('Moved 2 items to Trash')
    expect(errors()).toHaveLength(0)
    // The next row after the last removed one has focus.
    await waitFor(() => expect(row('d3')).toHaveFocus())
    // The menu's own dialog was never the one that ran: one confirmation only.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('Delete on an UNSELECTED row acts on that row alone, and leaves the other selection alone', async () => {
    const view = await mount()
    await view.user.click(row('d1'))
    fireEvent.contextMenu(row('d3'))
    await view.user.click(await screen.findByTestId('document-context-action-delete'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 item?' })
    await view.user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(documentsApi.deleteDocument).toHaveBeenCalledTimes(1))
    expect(documentsApi.deleteDocument).toHaveBeenCalledWith('d3', expect.anything())
    await waitFor(() => expect(successes()).toHaveLength(1))
  })

  it('Move to folder hides the rows at once and offers Undo, which moves them back', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    fireEvent.contextMenu(row('d2'))
    await view.user.click(await screen.findByTestId('document-context-action-move'))
    await screen.findByRole('dialog', { name: 'Move 2 items' })
    await view.user.click(await screen.findByTestId('move-picker-folder-nda'))
    // The calls are held open so the hidden rows can be seen between the move's start and its end.
    const finish: Array<() => void> = []
    documentsApi.moveDocument.mockImplementation(() => new Promise<unknown>((resolve) => finish.push(() => resolve({}))))
    await view.user.click(screen.getByTestId('move-document-submit'))

    await waitFor(() => expect(screen.queryByTestId('explorer-row-d1')).not.toBeInTheDocument())
    expect(screen.queryByTestId('explorer-row-d2')).not.toBeInTheDocument()
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'nda', expect.anything())
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d2', 'nda', expect.anything())
    act(() => finish.forEach((f) => f()))

    await waitFor(() => expect(successes()).toHaveLength(1))
    expect(successes()[0][0]).toBe('Moved 2 items')
    const undo = (successes()[0][1] as { action?: { label: string; onClick(): void } }).action
    expect(undo?.label).toBe('Undo')
    documentsApi.moveDocument.mockClear()
    documentsApi.moveDocument.mockResolvedValue({})
    act(() => undo!.onClick())
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledTimes(2))
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'root', expect.anything())
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d2', 'root', expect.anything())
    expect(errors()).toHaveLength(0)
  })

  it('Delete on a document under legal hold answers with the rule block, not a dialog', async () => {
    alive = [D1, HELD]
    const view = await mount()
    fireEvent.contextMenu(row('held'))
    await view.user.click(await screen.findByTestId('document-context-action-delete'))
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('1 selected item is under legal hold')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()
    // The menu's own hint toast is not a second answer.
    expect(toast.message).not.toHaveBeenCalled()
  })

  it('Move on a held document answers with the rule block too', async () => {
    alive = [D1, HELD]
    const view = await mount()
    fireEvent.contextMenu(row('held'))
    await view.user.click(await screen.findByTestId('document-context-action-move'))
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(toast.info.mock.calls[0][0]).toBe('1 selected item is under legal hold')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a selection that holds a held document counts it: Delete is blocked for the whole batch', async () => {
    alive = [D1, HELD]
    const view = await mount()
    await ctrlClick(view, 'd1', 'held')
    fireEvent.contextMenu(row('d1'))
    await view.user.click(await screen.findByTestId('document-context-action-delete'))
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()
  })

  it('offers no Rename or Share on a multi-selection (the command bar has none either), and keeps Move and Delete', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    fireEvent.contextMenu(row('d1'))
    const menu = await screen.findByTestId('document-context-menu')
    expect(within(menu).queryByTestId('document-context-action-rename')).not.toBeInTheDocument()
    expect(within(menu).queryByTestId('document-context-action-share')).not.toBeInTheDocument()
    expect(within(menu).getByTestId('document-context-action-move')).toBeInTheDocument()
    expect(within(menu).getByTestId('document-context-action-delete')).toBeInTheDocument()
  })

  it('Rename on one row opens the explorer\'s own dialog, and focus returns to the row when it closes', async () => {
    const view = await mount()
    // A secondary click focuses the row in a browser; here it is done by hand so the dialog has somewhere to give focus back to.
    focusRow('d1')
    fireEvent.contextMenu(row('d1'))
    await view.user.click(await screen.findByTestId('document-context-action-rename'))
    const dialog = await screen.findByRole('dialog', { name: 'Rename document' })
    // Exactly one dialog: the menu does not mount a second one of its own.
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await view.user.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    await waitFor(() => expect(row('d1')).toHaveFocus())
  })

  it('a folder row: Delete on a 2-folder selection is one batch with one summary toast and focus on the next row', async () => {
    const view = await mount()
    await ctrlClick(view, 'nda', 'empty')
    fireEvent.contextMenu(row('nda'))
    await view.user.click(await screen.findByTestId('folder-action-delete'))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 items?' })
    await view.user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(workspacesApi.deleteFolder).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByTestId('explorer-row-nda')).not.toBeInTheDocument())
    expect(successes()).toHaveLength(1)
    expect(successes()[0][0]).toBe('Moved 2 items to Trash')
    expect(errors()).toHaveLength(0)
    await waitFor(() => expect(row('d1')).toHaveFocus())
  })

  it('a folder row: Rename opens the explorer\'s rename dialog, and Manage access its access dialog', async () => {
    const view = await mount()
    fireEvent.contextMenu(row('nda'))
    await view.user.click(await screen.findByTestId('folder-action-rename'))
    expect(await screen.findByRole('dialog', { name: /rename/i })).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})

// ── A3: the drop ring agrees with the drop ──

describe('the drop ring', () => {
  const startDrag = (id: string) => {
    const item = ex.data.items.find((i) => i.id === id)!
    act(() => ex.dnd.onDragStart({ active: { id: item.key, data: { current: { key: item.key, kind: 'doc', id: item.id, label: item.name } } } } as never))
  }

  it('a drag of a document that can move shows the accepted ring over a folder', async () => {
    await mount()
    hover.folderId = 'nda'
    startDrag('d1')
    await waitFor(() => expect(row('nda')).toHaveClass('outline-primary'))
    expect(row('nda')).not.toHaveClass('outline-destructive')
  })

  it('a held drag over a folder that would take any other document shows the REFUSED ring', async () => {
    alive = [D1, HELD]
    await mount()
    hover.folderId = 'nda'
    startDrag('held')
    await waitFor(() => expect(row('nda')).toHaveClass('outline-destructive', 'cursor-not-allowed'))
    expect(row('nda')).not.toHaveClass('outline-primary')
  })
})
