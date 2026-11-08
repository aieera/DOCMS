// The explorer card, assembled: the REAL provider and every band and pane, with the API modules, the
// uploader and the toasts mocked. What is checked here is what only the card does: the list region's
// states, the keys and clicks on it, the desktop-drop zone, the drag-and-drop context and the pane
// toggle. What each band and pane does on its own is covered by its own test.

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import i18n from 'i18next'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import type { Document } from '@/types/api'
import foldersEn from '../../../../public/locales/en/folders.json'

import { Explorer } from '../Explorer'
import { axeInModes, makeDoc, makeFolder, renderExplorerPage, renderWithExplorer, type DeepPartial } from './harness'
import type { ExplorerContextValue } from '../ExplorerProvider'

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
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn() }))

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/api/admin', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/admin')>()), ...admin }))
vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }), reviewTagSuggestions: vi.fn() }))
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: () => ({ data: { nodes: [] }, isLoading: false, isError: false }) }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast }))

// ── the workspace: "Contracts", its root folder with two files, and a folder "NDAs" with one ──

const WORKSPACE = { id: 'ws-1', name: 'Contracts', document_count: '2', member_count: 1, created_at: '2026-01-01T00:00:00Z' }
// The wire sends int64 counts as strings.
const count = (n: number) => String(n) as unknown as number
const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/', document_count: count(2) })
const NDAS = makeFolder({ id: 'nda', name: 'NDAs', document_count: count(1) })
const EMPTY = makeFolder({ id: 'empty', name: 'Archive', document_count: count(0) })
const D1 = makeDoc({ id: 'd1', title: 'plan.pdf' })
const D2 = makeDoc({ id: 'd2', title: 'notes.pdf' })
const NDA_DOC = makeDoc({ id: 'nda-1', title: 'nda-draft.pdf', folder_id: 'nda' })
const page = (documents: Document[], next = '') => ({ documents, pagination: { next_page_token: next } })
const failure = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

function mockApis() {
  workspacesApi.getWorkspaces.mockResolvedValue([])
  workspacesApi.getWorkspace.mockResolvedValue(WORKSPACE)
  workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT, NDAS]))
  workspacesApi.getFolder.mockImplementation(async (id: string) => {
    if (id === 'gone') throw failure(404)
    if (id === 'locked') throw failure(403)
    return [ROOT, NDAS, EMPTY].find((f) => f.id === id)
  })
  documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
    if (params.query) return page([])
    if (params.folder_id === 'nda') return page([NDA_DOC])
    if (params.folder_id === 'empty') return page([])
    return page([D1, D2])
  })
  documentsApi.moveDocument.mockResolvedValue({})
  documentsApi.getVersions.mockResolvedValue([])
  admin.getAuditLog.mockResolvedValue({ events: [] })
}

/** Text as read aloud: without the bidi isolates around a name. */
const bare = (el: Element | null) => (el?.textContent ?? '').replace(/[⁦-⁩]/g, '')
const search = (r: { router: { state: { location: { search: unknown } } } }) => r.router.state.location.search as Record<string, unknown>
const region = () => screen.getByRole('region', { name: 'File explorer' })
const list = () => screen.getByTestId('explorer-list')
/** The folder search (its name isolates the folder). */
const searchField = () => screen.getByRole('searchbox', { name: (name) => name.replace(/[⁦-⁩]/g, '') === 'Search Contracts' })
const row = (id: string) => screen.getByTestId(`explorer-row-${id}`)
/** The ids of the rows drawn, in order. */
const rowIds = () => screen.getAllByTestId(/^explorer-row-/).map((el) => el.dataset.testid!.replace('explorer-row-', ''))
/** The page, once the open folder's rows have loaded. */
const loaded = async () => (await screen.findAllByTestId(/^explorer-row-/))[0]

async function mount(url = '/workspaces/ws-1') {
  const view = await renderExplorerPage(<Explorer />, { url })
  await loaded()
  return view
}

/** A drag event the way a browser raises it for files from the desktop. */
const files = (...list: File[]) => ({ dataTransfer: { types: ['Files'], files: list } })

beforeAll(() => {
  // The new-folder dialog reads its copy from the `folders` namespace, which the test setup does not load.
  i18n.addResourceBundle('en', 'folders', foldersEn, true, true)
})

beforeEach(() => {
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), ...Object.values(admin), uploader.uploadFiles, uploader.useUpload]) fn.mockReset()
  for (const fn of [...Object.values(notify), ...Object.values(toast)]) fn.mockReset()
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

describe('the card', () => {
  it('is the "File explorer" region, with the bands in order: address bar, commands, body, status', async () => {
    await mount()
    const card = region()
    expect(card.tagName).toBe('SECTION')
    expect(card).toHaveClass('rounded-[14px]', 'border', 'bg-card', 'shadow-sm', 'overflow-hidden', 'relative')
    const bands = [
      within(card).getByRole('navigation', { name: 'Folder path' }),
      within(card).getByRole('button', { name: 'New folder' }),
      within(card).getByTestId('explorer-list'),
      within(card).getByRole('complementary', { name: 'Details' }),
      within(card).getByText(/^3 items · /),
    ]
    bands.slice(1).forEach((el, i) => expect(bands[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy())
  })

  it('draws the folder tree, the list and the pane in that DOM order', async () => {
    await mount()
    const tree = screen.getByRole('navigation', { name: 'Folders' })
    expect(tree).toHaveClass('hidden', 'min-[1281px]:flex')
    const details = screen.getByRole('complementary', { name: 'Details' })
    expect(tree.compareDocumentPosition(list()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(list().compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('lists the folder first, then the files, and counts them in the status bar', async () => {
    await mount()
    expect(rowIds()).toEqual(['nda', 'd1', 'd2'])
    expect(screen.getByText(/^3 items · /)).toBeInTheDocument()
  })

  it('makes the list region a focus target that is no tab stop, in the height chain of the card', async () => {
    await mount()
    expect(list()).toHaveAttribute('tabindex', '-1')
    expect(list()).toHaveClass('flex', 'min-h-0', 'min-w-0', 'flex-1', 'flex-col')
  })
})

describe('opening folders', () => {
  it('double-click on a folder opens it: ?folder=, and the list loads its file', async () => {
    const view = await mount()
    fireEvent.doubleClick(row('nda'))
    await waitFor(() => expect(search(view).folder).toBe('nda'))
    await waitFor(() => expect(rowIds()).toEqual(['nda-1']))
    expect(documentsApi.getDocuments).toHaveBeenLastCalledWith('ws-1', expect.objectContaining({ folder_id: 'nda' }), { suppressErrorToast: true })
  })

  it('Back goes to the root again, and Forward comes back', async () => {
    const view = await mount()
    expect(screen.getByRole('button', { name: 'Back' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.doubleClick(row('nda'))
    await waitFor(() => expect(rowIds()).toEqual(['nda-1']))
    const back = screen.getByRole('button', { name: 'Back' })
    await waitFor(() => expect(back).not.toHaveAttribute('aria-disabled', 'true'))
    await act(async () => back.click())
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    await waitFor(() => expect(rowIds()).toEqual(['nda', 'd1', 'd2']))
    expect(screen.getByRole('button', { name: 'Forward' })).not.toHaveAttribute('aria-disabled', 'true')
  })
})

describe('a folder that cannot be opened', () => {
  it('404: says it is gone, offers the root, keeps Up and turns Back off', async () => {
    const view = await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=gone' })
    expect(await screen.findByRole('heading', { name: 'This folder no longer exists' })).toBeInTheDocument()
    // Up waits for the top-level list, which is two requests and can answer after the 404.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Up one folder' })).not.toHaveAttribute('aria-disabled', 'true'),
    )
    expect(screen.getByRole('button', { name: 'Back' })).toHaveAttribute('aria-disabled', 'true')
    // Nothing is listed or uploadable, and the pane has no folder to describe.
    expect(screen.queryByTestId(/^explorer-row-/)).not.toBeInTheDocument()
    expect(documentsApi.getDocuments).not.toHaveBeenCalled()
    await act(async () => screen.getByRole('button', { name: 'Go to workspace root' }).click())
    await waitFor(() => expect(search(view).folder).toBeUndefined())
    expect(await loaded()).toBeInTheDocument()
  })

  it('403: says it cannot be opened', async () => {
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=locked' })
    expect(await screen.findByRole('heading', { name: "You can't open this folder" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go to workspace root' })).toBeInTheDocument()
  })

  it('takes no files from the desktop: no overlay, nothing uploaded', async () => {
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=gone' })
    await screen.findByRole('heading', { name: 'This folder no longer exists' })
    fireEvent.dragEnter(region(), files(new File(['x'], 'a.pdf')))
    expect(screen.queryByText('Drop to upload')).not.toBeInTheDocument()
    fireEvent.drop(region(), files(new File(['x'], 'a.pdf')))
    expect(uploader.uploadFiles).not.toHaveBeenCalled()
  })
})

describe('list states', () => {
  it('an empty folder says so and offers Upload, which opens the picker', async () => {
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=empty' })
    const empty = await screen.findByTestId('explorer-empty')
    expect(within(empty).getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument()
    expect(bare(empty)).toContain('Upload files or drag them here to add them to Archive.')
    const click = vi.mocked(HTMLInputElement.prototype.click)
    click.mockClear()
    await act(async () => within(empty).getByRole('button', { name: 'Upload' }).click())
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('a search with no match names the query, and Clear search empties the field and focuses it', async () => {
    const view = await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?q=zzz' })
    const noMatch = await screen.findByTestId('explorer-no-match')
    expect(bare(within(noMatch).getByRole('heading'))).toBe('No files match “zzz”')
    expect(bare(noMatch)).toContain('Only Contracts is searched. Try another name or go up a folder.')
    const field = searchField()
    expect(field).toHaveValue('zzz')
    // The search field has a clear button of the same name: the list's is the one in the list region.
    await act(async () => within(list()).getByRole('button', { name: 'Clear search' }).click())
    await waitFor(() => expect(search(view).q).toBeUndefined())
    expect(field).toHaveValue('')
    expect(field).toHaveFocus()
    expect(await loaded()).toBeInTheDocument()
  })

  it('shows skeleton rows, never the empty state, while the folder loads', async () => {
    documentsApi.getDocuments.mockImplementation(() => new Promise(() => {}))
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=empty' })
    await screen.findByRole('grid', { name: 'Files' })
    expect(screen.queryByTestId('explorer-empty')).not.toBeInTheDocument()
    expect(screen.getByRole('grid', { name: 'Files' })).toHaveAttribute('aria-busy', 'true')
  })

  it('does not call a folder empty while another page is waiting', async () => {
    // The first page has no visible rows but a next token: the provider reads on, and the card says nothing yet.
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) =>
      params['pagination.page_token'] ? page([D1]) : page([], 'next'),
    )
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=empty' })
    expect(await screen.findByTestId('explorer-row-d1')).toBeInTheDocument()
    expect(screen.queryByTestId('explorer-empty')).not.toBeInTheDocument()
  })

  it('a list that failed to load says so, and Retry reads it again', async () => {
    documentsApi.getDocuments.mockRejectedValueOnce(failure(500))
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=empty' })
    expect(await screen.findByText("Couldn't load the files in this folder.")).toBeInTheDocument()
    expect(screen.queryByTestId('explorer-empty')).not.toBeInTheDocument()
    const calls = documentsApi.getDocuments.mock.calls.length
    await act(async () => within(list()).getByRole('button', { name: 'Retry' }).click())
    await waitFor(() => expect(documentsApi.getDocuments.mock.calls.length).toBeGreaterThan(calls))
    expect(await screen.findByTestId('explorer-empty')).toBeInTheDocument()
  })

  it('keeps the rows of a list whose LATER page failed: Load more files is its retry', async () => {
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
      if (params['pagination.page_token']) throw failure(500)
      return page([D1], 'next')
    })
    await mount()
    await act(async () => screen.getByRole('button', { name: 'Load more files' }).click())
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledTimes(2))
    expect(screen.getByTestId('explorer-row-d1')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load the files in this folder.")).not.toBeInTheDocument()
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
  })
})

describe('a list that fails while rows are listed', () => {
  const ERROR = new Error('HTTP 500')
  const item = () => {
    const doc = makeDoc({ id: 'd1', title: 'plan.pdf' })
    return { key: 'doc:d1', id: 'd1', kind: 'file', name: 'plan.pdf', doc } as never
  }

  it('keeps the rows and says so once, as a toast: there is no error state for a list that has rows', async () => {
    const it1 = item()
    await renderWithExplorer(<Explorer />, { value: { data: { items: [it1], error: ERROR }, visibleItems: [it1] } })
    expect(screen.getByTestId('explorer-row-d1')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load the files in this folder.")).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith("Couldn't load the files in this folder.")
  })

  it('a list with nothing to show gets the error state instead, and no toast: one failure, one message', async () => {
    await renderWithExplorer(<Explorer />, { value: { data: { items: [], error: ERROR } } })
    expect(screen.getByText("Couldn't load the files in this folder.")).toBeInTheDocument()
    expect(within(list()).getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('keeps the listed rows when a BACKGROUND refetch fails, on the real provider, and says so once', async () => {
    await mount()
    documentsApi.getDocuments.mockRejectedValue(failure(500))
    const calls = documentsApi.getDocuments.mock.calls.length
    // The page coming back into view refetches what is stale: a refetch of rows that are already listed.
    await act(async () => {
      window.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(documentsApi.getDocuments.mock.calls.length).toBeGreaterThan(calls))
    await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1))
    expect(notify.error).toHaveBeenCalledWith("Couldn't load the files in this folder.")
    expect(rowIds()).toEqual(['nda', 'd1', 'd2'])
    expect(screen.queryByText("Couldn't load the files in this folder.")).not.toBeInTheDocument()
    // The client's own toast is off for the request: the card's one toast is the only message.
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('what "nothing here" waits for', () => {
  // The provider's own loading flags are covered with the real hooks above; here each fact is
  // set alone, on a fake context, to show the card asks for all of them.
  const empty = (data: DeepPartial<ExplorerContextValue['data']>) => renderWithExplorer(<Explorer />, { value: { data: { items: [], ...data } } })

  it('says the folder is empty once everything has answered', async () => {
    await empty({})
    expect(screen.getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument()
  })

  it.each([
    ['the list is loading', { isLoading: true }],
    ['another page is waiting', { hasNextPage: true }],
    ['the open folder has not answered', { folderSettled: false }],
    ['the folder lists are loading', { isFoldersLoading: true }],
  ])('says nothing while %s: neither a state of the card nor the table\'s own "No results."', async (_why, data) => {
    await empty(data)
    expect(screen.queryByTestId('explorer-empty')).not.toBeInTheDocument()
    expect(screen.queryByTestId('explorer-no-match')).not.toBeInTheDocument()
    expect(screen.queryByText('No results.')).not.toBeInTheDocument()
  })

  it.each([
    ['the open folder has not answered', { folderSettled: false }],
    ['the folder lists are loading', { isFoldersLoading: true }],
  ])('draws the list in its loading state while %s, in Details and in Tiles', async (_why, data) => {
    const details = await empty(data)
    expect(screen.getByRole('grid', { name: 'Files' })).toHaveAttribute('aria-busy', 'true')
    details.unmount()
    await renderWithExplorer(<Explorer />, { value: { data: { items: [], ...data }, view: { mode: 'grid' } } })
    expect(screen.getByRole('listbox', { name: 'Files' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('No results.')).not.toBeInTheDocument()
  })

  it('leaves the list as it is, "Load more files" within reach, while another page is waiting (not a skeleton, not "No results.")', async () => {
    await empty({ hasNextPage: true })
    expect(screen.getByRole('grid', { name: 'Files' })).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('button', { name: 'Load more files' })).toBeInTheDocument()
    expect(screen.queryByText('No results.')).not.toBeInTheDocument()
  })

  it('once the folder has answered, the list is not in its loading state: the card says what it is', async () => {
    await empty({})
    expect(screen.queryByRole('grid', { name: 'Files' })).not.toBeInTheDocument()
    expect(screen.getByTestId('explorer-empty')).toBeInTheDocument()
  })

  it('keeps "Load more files" within reach when the rows read so far are all hidden', async () => {
    await empty({ hasNextPage: true })
    expect(screen.getByRole('button', { name: 'Load more files' })).toBeInTheDocument()
  })

  it('a search with nothing found waits for the folder lists too, before it says no file matches', async () => {
    await renderWithExplorer(<Explorer />, { value: { data: { items: [], isFoldersLoading: true }, search: { q: 'zzz' } } })
    expect(screen.queryByTestId('explorer-no-match')).not.toBeInTheDocument()
  })

  it('a folder whose every item a move is hiding reads as empty, with no page left to read', async () => {
    const doc = makeDoc({ id: 'd1', title: 'plan.pdf' })
    const item = { key: 'doc:d1', id: 'd1', kind: 'file', name: 'plan.pdf', doc } as never
    await renderWithExplorer(<Explorer />, { value: { data: { items: [item] }, visibleItems: [], actions: { movingKeys: new Set(['doc:d1']) } } })
    expect(screen.getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument()
  })
})

describe('a reload that keeps the previous rows', () => {
  // `isReloading` is the data hook's flag for a sort or a search reloading within the same folder.
  const reloading = (isReloading: boolean) => renderWithExplorer(<Explorer />, { value: { data: { items: [], isReloading } } })

  it('marks the list region busy while it lasts', async () => {
    await reloading(true)
    expect(list()).toHaveAttribute('aria-busy', 'true')
  })

  it('leaves the attribute off when nothing is reloading', async () => {
    await reloading(false)
    expect(list()).not.toHaveAttribute('aria-busy')
  })

  it('does not call a folder empty because its rows are being reloaded', async () => {
    // The hook keeps the previous rows while it reloads: the list is drawn, not the empty state.
    const doc = makeDoc({ id: 'd1', title: 'plan.pdf' })
    const item = { key: 'doc:d1', id: 'd1', kind: 'file', name: 'plan.pdf', doc } as never
    await renderWithExplorer(<Explorer />, { value: { data: { items: [item], isReloading: true }, visibleItems: [item] } })
    expect(list()).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByTestId('explorer-empty')).not.toBeInTheDocument()
    expect(screen.getByTestId('explorer-row-d1')).toBeInTheDocument()
  })
})

describe('views and the pane', () => {
  it('Tiles mode draws the listbox instead of the grid', async () => {
    useUIStore.setState({ browserViewMode: 'grid' })
    await renderExplorerPage(<Explorer />)
    // A role query over the whole page is slow under load: the default 1s timeout was a flake (C-M-16).
    expect(await screen.findByRole('listbox', { name: 'Files' }, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryByRole('grid', { name: 'Files' })).not.toBeInTheDocument()
    expect(await screen.findAllByRole('option', undefined, { timeout: 5000 })).toHaveLength(3)
  })

  it('the pane toggle removes and restores the Details landmark, in every mode of the pane', async () => {
    await mount()
    // Nothing selected: the open folder (the root).
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Details pane' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await act(async () => toggle.click())
    expect(screen.queryByRole('complementary', { name: 'Details' })).not.toBeInTheDocument()
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await act(async () => toggle.click())
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
  })

  it('draws no pane when the preference is closed', async () => {
    useUIStore.setState({ explorerPaneOpen: false })
    await mount()
    expect(screen.queryByRole('complementary', { name: 'Details' })).not.toBeInTheDocument()
  })
})

// QA #10: on a phone (≤640px) the pane is not a column under the list but a bottom sheet the pane
// toggle opens; the stored preference (which opens the column on a wide screen) does not pop it open.
describe('the pane on a phone', () => {
  const realMatchMedia = window.matchMedia
  beforeEach(() => {
    window.matchMedia = ((query: string) =>
      ({
        matches: query === '(max-width: 640px)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = realMatchMedia
  })

  it('is closed on arrival, whatever the stored preference, and the toggle opens it as a sheet', async () => {
    await mount()
    expect(screen.queryByRole('complementary', { name: 'Details' })).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Details pane' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await act(async () => toggle.click())
    const sheet = await screen.findByRole('dialog', { name: 'Details' })
    expect(within(sheet).getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
    // The sheet comes up from the bottom edge.
    expect(sheet).toHaveClass('bottom-0', 'inset-x-0')
    // The wide-screen preference is left as it was.
    expect(useUIStore.getState().explorerPaneOpen).toBe(true)
  })

  it('closes with Escape, and the toggle reads closed again', async () => {
    const { user } = await mount()
    await user.click(screen.getByRole('button', { name: 'Details pane' }))
    await screen.findByRole('dialog', { name: 'Details' })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Details' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Details pane' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('the selection and the list region', () => {
  const ctrlClick = async (view: Awaited<ReturnType<typeof mount>>, ...ids: string[]) => {
    await view.user.keyboard('{Control>}')
    for (const id of ids) await view.user.click(row(id))
    await view.user.keyboard('{/Control}')
  }

  it('Ctrl+click selects two rows; a click on the empty list area clears them', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    expect(screen.getByText(/2 selected/)).toBeInTheDocument()
    fireEvent.click(list())
    await waitFor(() => expect(screen.queryByText(/selected/)).not.toBeInTheDocument())
  })

  it('a click on a control of the list (Load more files) keeps the selection', async () => {
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) =>
      params['pagination.page_token'] ? page([makeDoc({ id: 'd3', title: 'more.pdf' })]) : page([D1, D2], 'next'),
    )
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    expect(screen.getByText(/^2 (of \d+ )?selected/)).toBeInTheDocument()
    await view.user.click(screen.getByRole('button', { name: 'Load more files' }))
    expect(await screen.findByTestId('explorer-row-d3')).toBeInTheDocument()
    expect(screen.getByText(/^2 (of \d+ )?selected/)).toBeInTheDocument()
  })

  it('a click on the table\'s header (the Status column, no control of its own) keeps the selection', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    fireEvent.click(within(list()).getByRole('columnheader', { name: 'Status' }))
    expect(screen.getByText(/2 selected/)).toBeInTheDocument()
  })

  it('a click on the footer\'s own chrome, beside its button, keeps the selection', async () => {
    documentsApi.getDocuments.mockResolvedValue(page([D1, D2], 'next'))
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    const chrome = screen.getByRole('button', { name: 'Load more files' }).parentElement!
    expect(chrome).toHaveAttribute('data-list-chrome')
    fireEvent.click(chrome)
    expect(screen.getByText(/^2 (of \d+ )?selected/)).toBeInTheDocument()
  })

  it('a click inside a dialog opened from a row (a portal child of the list) keeps the selection', async () => {
    const view = await mount()
    await ctrlClick(view, 'd1', 'd2')
    fireEvent.contextMenu(row('d1'))
    // Copy is a dialog of the row's own menu (a React child of the list region); Rename, Move and Delete are the provider's, beside the page.
    await view.user.click(await screen.findByTestId('document-context-action-copy'))
    const dialog = await screen.findByRole('dialog', { name: 'Copy document' })
    // Text inside the dialog: its click bubbles to the list region through the React tree.
    fireEvent.click(within(dialog).getByText('Copy document'))
    expect(screen.getByText(/2 selected/)).toBeInTheDocument()
    await view.user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('a key pressed on a row moves focus along the list', async () => {
    const view = await mount()
    await view.user.click(row('d1'))
    expect(row('d1')).toHaveFocus()
    await view.user.keyboard('{ArrowDown}')
    expect(row('d2')).toHaveFocus()
    expect(screen.getByText(/1 selected/)).toBeInTheDocument()
    await view.user.keyboard('{ArrowUp}{ArrowUp}')
    expect(row('nda')).toHaveFocus()
  })

  it('a key pressed on the list region itself walks the list too: End goes to the last item', async () => {
    const view = await mount()
    act(() => list().focus())
    expect(list()).toHaveFocus()
    await view.user.keyboard('{End}')
    expect(row('d2')).toHaveFocus()
  })

  it('Escape on a row clears the selection, and Enter on a folder opens it', async () => {
    const view = await mount()
    await view.user.click(row('d1'))
    expect(screen.getByText(/1 selected/)).toBeInTheDocument()
    await view.user.keyboard('{Escape}')
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
    row('nda').focus()
    await view.user.keyboard('{Enter}')
    await waitFor(() => expect(search(view).folder).toBe('nda'))
  })

  it('keys typed in the search field are not the list\'s', async () => {
    const view = await mount()
    await view.user.click(row('d1'))
    await view.user.click(searchField())
    await view.user.keyboard('{Delete}{ArrowDown}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(row('d2')).not.toHaveFocus()
  })
})

describe('files from the desktop', () => {
  it('dragging files over the card shows "Drop to upload" for the open folder, and leaving hides it', async () => {
    await mount()
    fireEvent.dragEnter(region(), files(new File(['x'], 'a.pdf')))
    const overlay = await screen.findByText('Drop to upload')
    expect(overlay.closest('[aria-hidden="true"]')).toHaveClass('absolute', 'inset-0')
    expect(screen.getByText((_, el) => el?.tagName === 'P' && (el.textContent ?? '').replace(/[⁦-⁩]/g, '') === 'Files will be added to Contracts.')).toBeInTheDocument()
    fireEvent.dragLeave(region(), files(new File(['x'], 'a.pdf')))
    expect(screen.queryByText('Drop to upload')).not.toBeInTheDocument()
  })

  it('a drop hands the files to the provider\'s one uploader', async () => {
    await mount()
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' })
    const txt = new File(['y'], 'b.txt', { type: 'text/plain' })
    fireEvent.dragEnter(region(), files(pdf, txt))
    fireEvent.drop(region(), files(pdf, txt))
    expect(uploader.uploadFiles).toHaveBeenCalledTimes(1)
    expect(uploader.uploadFiles).toHaveBeenCalledWith([pdf, txt])
    expect(screen.queryByText('Drop to upload')).not.toBeInTheDocument()
    // The picker, the command bar and the drop are one uploader: the card mounts none of its own.
    expect(uploader.useUpload).toHaveBeenLastCalledWith('ws-1', 'root')
  })

  it('uploads into the open folder', async () => {
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=nda' })
    await screen.findByTestId('explorer-row-nda-1')
    expect(uploader.useUpload).toHaveBeenLastCalledWith('ws-1', 'nda')
  })

  it('a drop of folders alone uploads nothing and says why', async () => {
    await mount()
    const dir = new File([], 'Contracts')
    const entry = { kind: 'file', getAsFile: () => dir, webkitGetAsEntry: () => ({ isFile: false, isDirectory: true }) }
    fireEvent.drop(region(), { dataTransfer: { types: ['Files'], files: [dir], items: [entry] } })
    expect(uploader.uploadFiles).not.toHaveBeenCalled()
    expect(notify.info).toHaveBeenCalledWith("Folders can't be uploaded. Drop the files inside them instead.")
  })

  it('says nothing about folders when only files were dropped', async () => {
    await mount()
    fireEvent.drop(region(), files(new File(['x'], 'a.pdf')))
    expect(uploader.uploadFiles).toHaveBeenCalledTimes(1)
    expect(notify.info).not.toHaveBeenCalled()
  })

  it('ignores a drag that carries no files (a link, text)', async () => {
    await mount()
    fireEvent.dragEnter(region(), { dataTransfer: { types: ['text/plain'] } })
    expect(screen.queryByText('Drop to upload')).not.toBeInTheDocument()
  })
})

// ── pointer drags in jsdom ──

// A mouse: any other pointer type on a row starts the context menu's long press.
const pointer = (clientX: number, clientY: number) => ({ clientX, clientY, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 })
/** The live region dnd-kit announces into, read without the bidi isolates around names. */
const announced = () => (document.querySelector('[role="status"][aria-live="assertive"]')?.textContent ?? '').replace(/[⁦-⁩]/g, '')

/** jsdom has no layout: give the folder row "NDAs" a box, so the pointer can be over it. */
function layOut() {
  const rect = (top: number, bottom: number) => ({ x: 0, y: top, left: 0, top, right: 400, bottom, width: 400, height: bottom - top, toJSON: () => ({}) })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === 'explorer-row-nda' ? rect(100, 140) : rect(0, 0)
  } as never)
}

/** Grabs the row of `id`, carries it past the drag distance, and over the folder row "NDAs" (laid out by `layOut`). */
async function dragOverNda(id: string, picked: () => void) {
  fireEvent.pointerDown(row(id), pointer(10, 10))
  // The first move past the distance starts the drag; the next one carries the pointer over the folder.
  fireEvent.pointerMove(document, pointer(40, 12))
  await waitFor(picked)
  fireEvent.pointerMove(document, pointer(40, 120))
}

describe('moving by drag and drop', () => {
  it('announces the drag by NAME, in the language of the app, not by id', async () => {
    await mount()
    fireEvent.pointerDown(row('d1'), pointer(10, 10))
    fireEvent.pointerMove(document, pointer(40, 10))
    await waitFor(() => expect(announced()).toBe('Picked up plan.pdf.'))
    expect(await screen.findByText('plan.pdf', { selector: 'bdi' })).toBeInTheDocument()
    fireEvent.pointerUp(document, pointer(40, 10))
    await waitFor(() => expect(announced()).toBe('Dropped plan.pdf. Nothing was moved.'))
    expect(documentsApi.moveDocument).not.toHaveBeenCalled()
  })

  it('a drop on a folder row moves the file there, announcing the folder by name', async () => {
    await mount()
    layOut()
    await dragOverNda('d1', () => expect(announced()).toBe('Picked up plan.pdf.'))
    await waitFor(() => expect(announced()).toBe('Over NDAs: plan.pdf.'))
    fireEvent.pointerUp(document, pointer(40, 120))
    await waitFor(() => expect(announced()).toBe('Dropped plan.pdf on NDAs.'))
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledTimes(1))
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'nda', expect.anything())
  })

  it('dragging a selection moves all of it and calls it "N items"', async () => {
    const view = await mount()
    layOut()
    await view.user.keyboard('{Control>}')
    await view.user.click(row('d1'))
    await view.user.click(row('d2'))
    await view.user.keyboard('{/Control}')
    await dragOverNda('d1', () => expect(announced()).toBe('Picked up 2 items.'))
    await waitFor(() => expect(announced()).toBe('Over NDAs: 2 items.'))
    fireEvent.pointerUp(document, pointer(40, 120))
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledTimes(2))
  })

  it('a folder over itself reads as refused, and its drop moves nothing and says "Nothing was moved"', async () => {
    await mount()
    layOut()
    await dragOverNda('nda', () => expect(announced()).toBe('Picked up NDAs.'))
    await waitFor(() => expect(announced()).toBe("NDAs can't be moved to NDAs."))
    fireEvent.pointerUp(document, pointer(40, 120))
    await waitFor(() => expect(announced()).toBe('Dropped NDAs. Nothing was moved.'))
    expect(workspacesApi.updateFolder).not.toHaveBeenCalled()
    expect(notify.info).not.toHaveBeenCalled()
  })

  it('a file under legal hold: the drag reads as refused, the drop moves nothing, and says nothing was moved while the toast says why', async () => {
    const held = makeDoc({ id: 'dh', title: 'held.pdf', lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })
    documentsApi.getDocuments.mockResolvedValue(page([held, D2]))
    await renderExplorerPage(<Explorer />)
    await screen.findByTestId('explorer-row-dh')
    layOut()
    await dragOverNda('dh', () => expect(announced()).toBe('Picked up held.pdf.'))
    await waitFor(() => expect(announced()).toBe("held.pdf can't be moved to NDAs."))
    fireEvent.pointerUp(document, pointer(40, 120))
    // The drop and the words agree: it did not move, and the drop said why (as the Move command does).
    await waitFor(() => expect(announced()).toBe('Dropped held.pdf. Nothing was moved.'))
    await waitFor(() => expect(notify.info).toHaveBeenCalledWith('1 selected item is under legal hold'))
    expect(documentsApi.moveDocument).not.toHaveBeenCalled()
  })

  it('carries no English instructions for a keyboard drag that does not exist', async () => {
    await mount()
    expect(document.body.textContent).not.toContain('To pick up a draggable item')
  })
})

describe('in Arabic', () => {
  it('names the region and the empty state from the Arabic catalogue, and the drop overlay too', async () => {
    await renderExplorerPage(<Explorer />, { url: '/workspaces/ws-1?folder=empty', lang: 'ar' })
    expect(await screen.findByRole('region', { name: 'مستعرض الملفات' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'هذا المجلد فارغ' })).toBeInTheDocument()
    fireEvent.dragEnter(screen.getByRole('region', { name: 'مستعرض الملفات' }), files(new File(['x'], 'a.pdf')))
    expect(await screen.findByText('أسقط للرفع')).toBeInTheDocument()
  })

  it('announces a pointer drag from the Arabic catalogue, by name', async () => {
    await renderExplorerPage(<Explorer />, { lang: 'ar' })
    await loaded()
    layOut()
    await dragOverNda('d1', () => expect(announced()).toBe('تم التقاط plan.pdf.'))
    await waitFor(() => expect(announced()).toBe('فوق NDAs: plan.pdf.'))
    fireEvent.pointerUp(document, pointer(40, 120))
    await waitFor(() => expect(announced()).toBe('تم إسقاط plan.pdf على NDAs.'))
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'nda', expect.anything()))
  })

  it('announces a refused drop in Arabic, too', async () => {
    await renderExplorerPage(<Explorer />, { lang: 'ar' })
    await loaded()
    layOut()
    await dragOverNda('nda', () => expect(announced()).toBe('تم التقاط NDAs.'))
    await waitFor(() => expect(announced()).toBe('لا يمكن نقل NDAs إلى NDAs.'))
    fireEvent.pointerUp(document, pointer(40, 120))
    await waitFor(() => expect(announced()).toBe('تم إسقاط NDAs دون نقله.'))
  })
})

describe('axe', () => {
  it('the populated card has no violations (light, dark, RTL)', async () => {
    await axeInModes(async (mode) => {
      const view = await renderExplorerPage(<Explorer />, { mode })
      await loaded()
      return view
    })
  }, 30_000)

  it('the empty, no-match and unavailable states have no violations (light, dark, RTL)', async () => {
    for (const url of ['/workspaces/ws-1?folder=empty', '/workspaces/ws-1?q=zzz', '/workspaces/ws-1?folder=gone']) {
      await axeInModes(async (mode) => {
        const view = await renderExplorerPage(<Explorer />, { url, mode })
        await screen.findByRole('heading', { level: 2, name: /empty|No files match|no longer exists/ })
        return view
      })
    }
  }, 60_000)

  it('Tiles mode has no violations', async () => {
    useUIStore.setState({ browserViewMode: 'grid' })
    await axeInModes(async (mode) => {
      const view = await renderExplorerPage(<Explorer />, { mode })
      await screen.findByRole('listbox', { name: 'Files' })
      await screen.findAllByRole('option')
      return view
    })
  }, 30_000)
})
