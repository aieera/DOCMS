// The data hook behind the workspace files page: the workspace, the folder being viewed, its
// child folders, the paged document list (sorted and filtered by the server), the root folder
// and the ancestors, plus the classification of each failure. The route and the provider read
// all of it through this one result.

import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ExplorerSearch } from '@/components/explorer/explorerItem'
import { useUIStore } from '@/store/uiStore'
import type { Document, Folder } from '@/types/api'

/** The page reports a list that failed to load itself, so its requests turn the client's own toast off. */
const QUIET = { suppressErrorToast: true }
const getDocuments = vi.hoisted(() => vi.fn())
const getWorkspace = vi.hoisted(() => vi.fn())
const getFolders = vi.hoisted(() => vi.fn())
const getFolder = vi.hoisted(() => vi.fn())
const updateFolder = vi.hoisted(() => vi.fn())

vi.mock('@/api/documents', () => ({
  getDocuments,
  getDocument: vi.fn(),
  updateDocument: vi.fn(),
  deleteDocument: vi.fn(),
  moveDocument: vi.fn(),
  copyDocument: vi.fn(),
}))
vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getWorkspace,
  getFolders,
  getFolder,
  updateFolder,
}))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: vi.fn(actual.can) }
})

import { can } from '@/lib/capabilities'
import { invalidateDocuments } from '@/hooks/queryInvalidation'
import { useRenameFolder } from '@/hooks/useFolders'
import { documentListParams, useExplorerData } from '../useExplorerData'

const WS = 'ws-1'

function folder(id: string, name: string, over: Partial<Folder> = {}): Folder {
  return {
    id,
    workspace_id: WS,
    name,
    path: `/${name}`,
    document_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

function doc(id: string, title: string): Document {
  return { id, title, workspace_id: WS, lifecycle_state: 'LIFECYCLE_STATE_ACTIVE', total_size_bytes: '10' } as unknown as Document
}

const page = (docs: Document[], next = '') => ({ documents: docs, pagination: { next_page_token: next } })

const ROOT = folder('root', 'Root', { document_count: '3' as never })
const NDA = folder('nda', 'NDAs')
const CONTRACTS = folder('contracts', 'Contracts')

/** Child folders by parent id; `root` is the top level (a request with no parent). */
let children: Record<string, Folder[]>

function wrapper({ children: kids }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{kids}</QueryClientProvider>
}
let client: QueryClient

function render(search: ExplorerSearch = {}, ws = WS) {
  return renderHook(({ s, w }: { s: ExplorerSearch; w: string }) => useExplorerData(w, s), {
    wrapper,
    initialProps: { s: search, w: ws },
  })
}

const keys = (r: { current: { items: { key: string }[] } }) => r.current.items.map((i) => i.key)

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Serve `getFolder` from a map of folder details by id (an unknown id is a 404). */
function serveFolders(tree: Record<string, Folder & { ancestors?: Folder[] }>) {
  getFolder.mockImplementation(async (id: string) => {
    const f = tree[id]
    if (!f) throw { response: { status: 404 } }
    return { ...f }
  })
}
const folderIdsRequested = () => getFolder.mock.calls.map((c) => c[0])

afterEach(async () => {
  await i18n.changeLanguage('en')
})

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, staleTime: 60_000 } } })
  children = { root: [ROOT, NDA] }
  getDocuments.mockReset().mockResolvedValue(page([doc('d1', 'a.pdf'), doc('d2', 'b.pdf')]))
  getWorkspace.mockReset().mockResolvedValue({ id: WS, name: 'Acme' })
  getFolders.mockReset().mockImplementation(async (_ws: string, parentId?: string) => children[parentId ?? 'root'] ?? [])
  getFolder.mockReset().mockImplementation(async (id: string) => ({ ...folder(id, id.toUpperCase()), ancestors: [] }))
  updateFolder.mockReset().mockResolvedValue({})
  vi.mocked(can).mockReset().mockReturnValue(false)
  useUIStore.setState({ explorerSort: { sort: 'name', dir: 'asc' } })
})

describe('documentListParams', () => {
  it('names the folder, the server sort and a page of 100', () => {
    expect(documentListParams('f1', 'modified', 'desc')).toEqual({
      folder_id: 'f1',
      sort_by: 'updated_at',
      sort_order: 'SORT_ORDER_DESC',
      'pagination.page_size': '100',
    })
  })

  it('adds the trimmed query only when there is one', () => {
    expect(documentListParams('f1', 'name', 'asc', ' nda ')).toMatchObject({ query: 'nda', sort_by: 'title', sort_order: 'SORT_ORDER_ASC' })
    expect(documentListParams('f1', 'name', 'asc', '   ')).not.toHaveProperty('query')
    expect(documentListParams('f1', 'name', 'asc', '')).not.toHaveProperty('query')
    expect(documentListParams('f1', 'name', 'asc')).not.toHaveProperty('query')
  })
})

describe('at the workspace root', () => {
  it('lists the designated root folder, folders first, then the files in server order', async () => {
    const { result } = render()
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2']))
    expect(getDocuments).toHaveBeenCalledWith(WS, {
      folder_id: 'root',
      sort_by: 'title',
      sort_order: 'SORT_ORDER_ASC',
      'pagination.page_size': '100',
    }, QUIET)
    expect(result.current.cwdId).toBe('root')
    expect(result.current.cwdName).toBe('Acme')
    expect(result.current.rootFolder?.id).toBe('root')
    // The root folder is the view itself, so its card is hidden.
    expect(result.current.folders.map((f) => f.id)).toEqual(['nda'])
    expect(result.current.folder).toBeUndefined()
    expect(result.current.parentId).toBeNull()
    expect(result.current.ancestors).toEqual([])
    expect(result.current.workspace?.name).toBe('Acme')
    expect(result.current.isLoading).toBe(false)
  })

  it('is loading until the folder list and the first page have arrived', async () => {
    const { result } = render()
    expect(result.current.isLoading).toBe(true)
    expect(result.current.isFoldersLoading).toBe(true)
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isFoldersLoading).toBe(false)
  })

  it('does not list documents when there are no folders at all, and cwdId is null', async () => {
    children = { root: [] }
    const { result } = render()
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    await act(async () => {})
    expect(getDocuments).not.toHaveBeenCalled()
    expect(result.current.cwdId).toBeNull()
    expect(result.current.items).toEqual([])
    expect(result.current.isLoading).toBe(false)
  })

  it('counts the root folder documents plus the folders shown (int64 string, never concatenated)', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.totalCount).toBe(4) // '3' + 1 folder (NDAs); the root folder itself is not counted
  })

  it('shows the child folders in a stable name order', async () => {
    children = { root: [NDA, ROOT, CONTRACTS] }
    const { result } = render()
    await waitFor(() => expect(keys(result)).toEqual(['folder:contracts', 'folder:nda', 'doc:d1', 'doc:d2']))
  })
})

// QA: "the workspace has two inconsistent root levels: the top level and 'Demo › Root' show
// different files". The top level listed the root folder's files, but its folders from the parentless
// list, so whatever sat inside the root folder was on 'Demo › Root' and nowhere else. The level is one.
describe('one root level', () => {
  const INSIDE = folder('inside', 'QA Transfer Target', { parent_folder_id: 'root' })

  beforeEach(() => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) =>
      parentId === 'root' ? [INSIDE] : parentId ? (children[parentId] ?? []) : [ROOT, NDA],
    )
  })

  it('shows what is inside the root folder at the top level, beside the parentless folders', async () => {
    const { result } = render()
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'folder:inside', 'doc:d1', 'doc:d2']))
    expect(result.current.totalCount).toBe(5) // '3' + the two folders
  })

  it('reads a link to the root folder as the top level, with the same items', async () => {
    const top = render()
    await waitFor(() => expect(top.result.current.isLoading).toBe(false))
    const atRoot = render({ folder: 'root' })
    await waitFor(() => expect(atRoot.result.current.isLoading).toBe(false))

    expect(keys(atRoot.result)).toEqual(keys(top.result))
    expect(atRoot.result.current.folder).toBeUndefined()
    expect(atRoot.result.current.folderFailure).toBeNull()
    expect(atRoot.result.current.cwdId).toBe('root')
    expect(atRoot.result.current.cwdName).toBe('Acme')
    expect(atRoot.result.current.ancestors).toEqual([])
    expect(atRoot.result.current.parentId).toBeNull()
  })

  it('never names the root folder, even when its details arrive before the list that identifies it', async () => {
    const list = deferred<Folder[]>()
    getFolders.mockImplementation((_ws: string, parentId?: string) => (parentId ? Promise.resolve([INSIDE]) : list.promise))
    getFolder.mockResolvedValue({ ...ROOT, ancestors: [] })
    const { result } = render({ folder: 'root' })
    await waitFor(() => expect(getFolder).toHaveBeenCalled())
    await act(async () => {})

    expect(result.current.folder).toBeUndefined()
    expect(result.current.cwdName).toBe('')

    await act(async () => list.resolve([ROOT, NDA]))
    await waitFor(() => expect(result.current.cwdName).toBe('Acme'))
  })

  it('still opens a parentless folder that is not the root folder', async () => {
    getFolder.mockResolvedValue({ ...NDA, ancestors: [] })
    const { result } = render({ folder: 'nda' })
    await waitFor(() => expect(result.current.folder?.id).toBe('nda'))
    expect(result.current.cwdName).toBe('NDAs')
  })

  it('stays loading until the folders inside the root folder have arrived', async () => {
    const inside = deferred<Folder[]>()
    getFolders.mockImplementation((_ws: string, parentId?: string) => (parentId === 'root' ? inside.promise : Promise.resolve([ROOT, NDA])))
    const { result } = render()
    await waitFor(() => expect(getFolders).toHaveBeenCalledWith(WS, 'root', QUIET))
    expect(result.current.isLoading).toBe(true)
    expect(result.current.isFoldersLoading).toBe(true)
    await act(async () => inside.resolve([INSIDE]))
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(keys(result)).toEqual(['folder:nda', 'folder:inside', 'doc:d1', 'doc:d2'])
  })

  it('exposes a failure of that list, and Retry asks again', async () => {
    let up = false
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (parentId !== 'root') return [ROOT, NDA]
      if (!up) throw new Error('boom')
      return [INSIDE]
    })
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    up = true
    act(() => result.current.refetch())
    await waitFor(() => expect(result.current.error).toBeNull())
    await waitFor(() => expect(keys(result)).toContain('folder:inside'))
  })

  it('an empty root level is empty: no folders, no files, nothing loading', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT]))
    getDocuments.mockResolvedValue(page([]))
    const { result } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.items).toEqual([])
    expect(result.current.cwdId).toBe('root')
    expect(result.current.error).toBeNull()
  })

  it('asks for nothing inside a root folder a workspace does not have', async () => {
    getFolders.mockImplementation(async () => [])
    const { result } = render()
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    await act(async () => {})
    expect(getFolders.mock.calls.every((c) => c[1] === undefined)).toBe(true)
    expect(result.current.isLoading).toBe(false)
  })
})

// A folder grant admits a caller to the workspace, and nothing else in it: the server's top-level
// list for them is what they hold, at any depth, and the root folder is not among it.
describe('a caller here by a grant alone', () => {
  const GRANTED = folder('granted', 'Contracts', { parent_folder_id: 'hidden-root' })
  const INNER = folder('inner', 'Signed', { parent_folder_id: 'granted' })

  beforeEach(() => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [GRANTED, INNER]))
  })

  it('finds the granted folders at the top level', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.folders.map((f) => f.id)).toEqual(['granted', 'inner']))
    expect(result.current.rootFolder).toBeUndefined()
    expect(result.current.isLoading).toBe(false)
  })

  it('goes Up to the top level, never into a parent they cannot open', async () => {
    getFolder.mockResolvedValue(GRANTED)
    const { result } = render({ folder: 'granted' })
    await waitFor(() => expect(result.current.folder).toBeDefined())
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    expect(result.current.parentKnown).toBe(true)
    expect(result.current.parentId).toBeNull()
    await act(async () => {})
    expect(getFolder).toHaveBeenCalledTimes(1) // no ancestor walk into the hidden parent
    expect(result.current.ancestors).toEqual([])
    expect(result.current.isAncestorsLoading).toBe(false)
  })

  it('goes Up to a parent that is theirs too', async () => {
    getFolder.mockImplementation(async (id: string) => (id === 'inner' ? INNER : GRANTED))
    const { result } = render({ folder: 'inner' })
    await waitFor(() => expect(result.current.folder).toBeDefined())
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    expect(result.current.parentId).toBe('granted')
  })
})

describe('the sort', () => {
  it('sends the URL sort, direction and trimmed query to the server and filters only the folders', async () => {
    children = { root: [ROOT, NDA, CONTRACTS, folder('other', 'Archive NDA 2024')] }
    const { result } = render({ sort: 'size', dir: 'desc', q: ' nda ' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments).toHaveBeenCalledWith(WS, {
      folder_id: 'root',
      sort_by: 'size_bytes',
      sort_order: 'SORT_ORDER_DESC',
      'pagination.page_size': '100',
      query: 'nda',
    }, QUIET)
    // Case-insensitive contains, equal sizes tie by name; the files are the server's answer and are not filtered again.
    await waitFor(() => expect(keys(result)).toEqual(['folder:other', 'folder:nda', 'doc:d1', 'doc:d2']))
    expect(result.current.folders).toHaveLength(3) // `folders` stays unfiltered
    expect(result.current.sort).toBe('size')
    expect(result.current.dir).toBe('desc')
  })

  it('matches the filter case-insensitively', async () => {
    const { result } = render({ q: 'nDa' })
    await waitFor(() => expect(keys(result)).toContain('folder:nda'))
  })

  it('sorts the folders client-side by the same column and direction', async () => {
    children = {
      root: [
        ROOT,
        folder('a', 'A', { document_count: 1 }),
        folder('b', 'B', { document_count: '5' as never }),
        folder('c', 'C', { document_count: 3 }),
      ],
    }
    const { result } = render({ sort: 'size' })
    await waitFor(() => expect(keys(result).slice(0, 3)).toEqual(['folder:b', 'folder:c', 'folder:a']))
  })

  it("lists by name while the server cannot sort by type, and says so ('type' becomes 'name')", async () => {
    const { result } = render({ sort: 'type' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'title', sort_order: 'SORT_ORDER_ASC' })
    expect(result.current.sort).toBe('name')
  })

  it("sorts by type when the capability is on", async () => {
    vi.mocked(can).mockImplementation((cap) => cap === 'files.sortByType')
    const { result } = render({ sort: 'type' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'mime_type' })
    expect(result.current.sort).toBe('type')
  })

  it('downgrades a persisted type sort the same way', async () => {
    useUIStore.setState({ explorerSort: { sort: 'type', dir: 'desc' } })
    const { result } = render()
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'title', sort_order: 'SORT_ORDER_DESC' })
    expect(result.current.sort).toBe('name')
    expect(result.current.dir).toBe('desc')
  })

  it('falls back to the persisted sort when the URL has none', async () => {
    useUIStore.setState({ explorerSort: { sort: 'modified', dir: 'desc' } })
    const { result } = render()
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'updated_at', sort_order: 'SORT_ORDER_DESC' })
    expect(result.current.sort).toBe('modified')
    expect(result.current.dir).toBe('desc')
  })

  it('a URL sort without a direction starts in that sort\'s own direction, not the persisted one', async () => {
    useUIStore.setState({ explorerSort: { sort: 'modified', dir: 'desc' } })
    const { result } = render({ sort: 'name' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'title', sort_order: 'SORT_ORDER_ASC' })
    expect(result.current.dir).toBe('asc')
  })

  it('a URL direction alone flips the persisted sort', async () => {
    const { result } = render({ dir: 'desc' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'title', sort_order: 'SORT_ORDER_DESC' })
    expect(result.current.sort).toBe('name')
  })

  it('lists by name ascending when the persisted preference is corrupt', async () => {
    useUIStore.setState({ explorerSort: { sort: 'bogus', dir: 'x' } as never })
    const { result } = render()
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
    expect(getDocuments.mock.calls[0][1]).toMatchObject({ sort_by: 'title', sort_order: 'SORT_ORDER_ASC' })
    expect(result.current.sort).toBe('name')
    expect(result.current.dir).toBe('asc')
  })
})

describe('inside a folder', () => {
  beforeEach(() => {
    children = { root: [ROOT, NDA], f1: [folder('g1', 'Sub', { parent_folder_id: 'f1' })] }
  })

  it('turns the client\'s own error toast off on every list request: the card reports a failed list itself', async () => {
    getFolder.mockResolvedValue({ ...folder('f1', 'Q3'), ancestors: [] })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(keys(result)).toEqual(['folder:g1', 'doc:d1', 'doc:d2']))
    expect(getDocuments.mock.calls.length).toBeGreaterThan(0)
    expect(getFolders.mock.calls.length).toBeGreaterThan(1) // the top-level list and the open folder's children
    for (const call of [...getDocuments.mock.calls, ...getFolders.mock.calls]) expect(call[2]).toEqual(QUIET)
  })

  it('lists that folder (not the root), with its own child folders', async () => {
    getFolder.mockResolvedValue({ ...folder('f1', 'Q3'), ancestors: [] })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(keys(result)).toEqual(['folder:g1', 'doc:d1', 'doc:d2']))
    expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ folder_id: 'f1' }), QUIET)
    expect(getFolders).toHaveBeenCalledWith(WS, 'f1', QUIET)
    expect(result.current.cwdId).toBe('f1')
    expect(result.current.cwdName).toBe('Q3')
    expect(result.current.folder?.id).toBe('f1')
    // The root folder is not hidden from a subfolder's child list and is not the listing either.
    expect(result.current.folders.map((f) => f.id)).toEqual(['g1'])
  })

  it('reads the folder with its error toast suppressed (the failure renders in the list)', async () => {
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.folder).toBeDefined())
    expect(getFolder).toHaveBeenCalledWith('f1', { suppressErrorToast: true })
  })

  it('keeps the root folder in every view, from the same list the tree uses (PF-18)', async () => {
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.rootFolder?.id).toBe('root'))
    expect(getFolders).toHaveBeenCalledWith(WS, undefined, QUIET)
    // The tree's cache key, so the explorer adds no request of its own.
    expect(client.getQueryData(['folders', WS, 'root'])).toEqual([ROOT, NDA])
    expect(result.current.cwdId).toBe('f1')
  })

  it('counts the folder\'s documents (an int64 string) plus its child folders', async () => {
    getFolder.mockResolvedValue({ ...folder('f1', 'Q3', { document_count: '7' as never }), ancestors: [] })
    children.f1 = [folder('g1', 'A'), folder('g2', 'B')]
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.totalCount).toBe(9)
  })

  it('does not borrow the root count while the folder is still loading', async () => {
    getFolder.mockReturnValue(new Promise(() => {}))
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    expect(result.current.totalCount).toBe(0) // the root's 3 (and its 1 folder) are not borrowed
  })

  it('uses the ancestors the server sends, the root folder dropped, with no walk', async () => {
    getFolder.mockResolvedValue({ ...folder('f2', 'Deep', { parent_folder_id: 'A' }), ancestors: [ROOT, folder('A', 'A')] })
    const { result } = render({ folder: 'f2' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['A']))
    expect(result.current.parentId).toBe('A')
    await act(async () => {})
    expect(getFolder).toHaveBeenCalledTimes(1)
    expect(result.current.isAncestorsLoading).toBe(false)
  })

  it('keeps a server-sent top-level ancestor that is not the root folder', async () => {
    getFolder.mockResolvedValue({ ...folder('f2', 'Deep', { parent_folder_id: 'A' }), ancestors: [NDA, folder('A', 'A')] })
    const { result } = render({ folder: 'f2' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['nda', 'A']))
    expect(result.current.parentId).toBe('A')
  })

  it('has no parent (Up goes to the workspace root) for a folder with no ancestors', async () => {
    getFolder.mockResolvedValue({ ...folder('f1', 'Q3'), ancestors: [] })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.folder).toBeDefined())
    expect(result.current.ancestors).toEqual([])
    expect(result.current.parentId).toBeNull()
  })

  it('while the folder is loading it is undefined with no failure, and nothing is listed yet (PF-46)', async () => {
    getFolder.mockReturnValue(new Promise(() => {}))
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    expect(result.current.folder).toBeUndefined()
    expect(result.current.folderFailure).toBeNull()
    expect(result.current.cwdName).toBe('')
    expect(result.current.isLoading).toBe(true)
    expect(getDocuments).not.toHaveBeenCalled()
  })

  it('shows skeletons, never the previous folder\'s rows, after a folder change', async () => {
    getDocuments.mockImplementation((_ws: string, params: Record<string, string>) =>
      params.folder_id === 'f2' ? new Promise(() => {}) : Promise.resolve(page([doc('d1', 'a.pdf')])),
    )
    const { result, rerender } = render({ folder: 'f1' })
    await waitFor(() => expect(keys(result)).toEqual(['folder:g1', 'doc:d1']))

    rerender({ s: { folder: 'f2' }, w: WS })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ folder_id: 'f2' }), QUIET))
    expect(result.current.items).toEqual([])
    expect(result.current.isLoading).toBe(true)
    expect(result.current.cwdId).toBe('f2')
  })
})

describe('a new sort or search of the same folder (the previous rows stay until the new ones arrive)', () => {
  /** getDocuments answers by the sort and the query it is given; `hold` keeps one request open. */
  function serve(answers: Record<string, Document[]>, hold?: { key: string; gate: Promise<void> }) {
    getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
      const key = `${params.folder_id}|${params.sort_by}|${params.sort_order}|${params.query ?? ''}`
      if (hold && hold.key === key) await hold.gate
      return page(answers[key] ?? [])
    })
  }
  const NAME_ASC = 'root|title|SORT_ORDER_ASC|'
  const NAME_DESC = 'root|title|SORT_ORDER_DESC|'
  const docs = [doc('d1', 'a.pdf'), doc('d2', 'b.pdf'), doc('d3', 'c.pdf')]

  it('keeps the old rows while a new sort of the folder loads, then shows the new order', async () => {
    const gate = deferred<void>()
    serve({ [NAME_ASC]: docs, [NAME_DESC]: [...docs].reverse() }, { key: NAME_DESC, gate: gate.promise })
    const { result, rerender } = render()
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2', 'doc:d3']))
    expect(result.current.isReloading).toBe(false)

    rerender({ s: { sort: 'name', dir: 'desc' }, w: WS })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ sort_order: 'SORT_ORDER_DESC' }), QUIET))
    // Nothing disappears: the old rows, a quiet reload, no skeleton.
    expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2', 'doc:d3'])
    expect(result.current.isReloading).toBe(true)
    expect(result.current.isLoading).toBe(false)
    expect(result.current.hasNextPage).toBe(false)

    await act(async () => gate.resolve())
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d3', 'doc:d2', 'doc:d1']))
    expect(result.current.isReloading).toBe(false)
    expect(result.current.isLoading).toBe(false)
  })

  it('keeps the old rows of a search while it is asked, then drops the rows that do not match', async () => {
    const gate = deferred<void>()
    serve({ [NAME_ASC]: docs, 'root|title|SORT_ORDER_ASC|b': [docs[1]] }, { key: 'root|title|SORT_ORDER_ASC|b', gate: gate.promise })
    const { result, rerender } = render()
    await waitFor(() => expect(keys(result)).toContain('doc:d3'))

    rerender({ s: { q: 'b' }, w: WS })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ query: 'b' }), QUIET))
    expect(keys(result)).toEqual(expect.arrayContaining(['doc:d1', 'doc:d2', 'doc:d3']))
    expect(result.current.isReloading).toBe(true)

    await act(async () => gate.resolve())
    await waitFor(() => expect(keys(result).filter((k) => k.startsWith('doc:'))).toEqual(['doc:d2']))
    expect(result.current.isReloading).toBe(false)
  })

  it('shows the skeleton, not an empty list for the new query, when there were no rows to keep', async () => {
    const gate = deferred<void>()
    children = { root: [ROOT] } // no folders either
    serve({ [NAME_ASC]: [], 'root|title|SORT_ORDER_ASC|x': [docs[0]] }, { key: 'root|title|SORT_ORDER_ASC|x', gate: gate.promise })
    const { result, rerender } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.items).toEqual([])

    rerender({ s: { q: 'x' }, w: WS })
    await waitFor(() => expect(result.current.isLoading).toBe(true))
    expect(result.current.items).toEqual([])

    await act(async () => gate.resolve())
    await waitFor(() => expect(keys(result)).toEqual(['doc:d1']))
    expect(result.current.isLoading).toBe(false)
  })

  it('shows the cached answer of a sort it has seen at once: not a reload', async () => {
    serve({ [NAME_ASC]: docs, [NAME_DESC]: [...docs].reverse() })
    const { result, rerender } = render()
    await waitFor(() => expect(keys(result)).toContain('doc:d3'))
    rerender({ s: { sort: 'name', dir: 'desc' }, w: WS })
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d3', 'doc:d2', 'doc:d1']))
    rerender({ s: {}, w: WS })
    expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2', 'doc:d3'])
    expect(result.current.isReloading).toBe(false)
  })

  it('never shows another folder\'s rows: a folder change is a skeleton, whatever the sort', async () => {
    getDocuments.mockImplementation((_ws: string, params: Record<string, string>) =>
      params.folder_id === 'f2' ? new Promise(() => {}) : Promise.resolve(page([doc('d1', 'a.pdf')])),
    )
    const { result, rerender } = render({ folder: 'f1' })
    await waitFor(() => expect(keys(result)).toEqual(['doc:d1']))

    // The folder AND the sort change together.
    rerender({ s: { folder: 'f2', sort: 'name', dir: 'desc' }, w: WS })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ folder_id: 'f2' }), QUIET))
    expect(result.current.items.filter((i) => i.kind === 'file')).toEqual([])
    expect(result.current.isReloading).toBe(false)
    expect(result.current.isLoading).toBe(true)
  })

  it('never shows another workspace\'s rows', async () => {
    getDocuments.mockImplementation((ws: string) => (ws === 'ws-2' ? new Promise(() => {}) : Promise.resolve(page([doc('d1', 'a.pdf')]))))
    getWorkspace.mockImplementation(async (id: string) => ({ id, name: id }))
    const { result, rerender } = render({}, WS)
    await waitFor(() => expect(keys(result)).toContain('doc:d1'))

    rerender({ s: {}, w: 'ws-2' })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith('ws-2', expect.anything(), QUIET))
    expect(result.current.items.filter((i) => i.kind === 'file')).toEqual([])
    expect(result.current.isReloading).toBe(false)
  })

  it('never pages from the old list\'s cursor while its rows are on show: no next page, nothing fetched, the old token unused', async () => {
    const gate = deferred<void>()
    getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => {
      if (params.sort_order === 'SORT_ORDER_DESC') {
        await gate.promise
        return page([...docs].reverse())
      }
      return page(docs, 't1') // the old list has more to read
    })
    const { result, rerender } = render()
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))
    expect(keys(result)).toContain('doc:d3')

    rerender({ s: { sort: 'name', dir: 'desc' }, w: WS })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledWith(WS, expect.objectContaining({ sort_order: 'SORT_ORDER_DESC' }), QUIET))
    // The old rows are still on show (placeholder), with the old order's cursor behind them.
    expect(result.current.isReloading).toBe(true)
    expect(keys(result)).toContain('doc:d1')
    expect(result.current.hasNextPage).toBe(false)
    const calls = getDocuments.mock.calls.length
    act(() => result.current.fetchNextPage())
    expect(getDocuments).toHaveBeenCalledTimes(calls)

    await act(async () => gate.resolve())
    await waitFor(() => expect(result.current.isReloading).toBe(false))
    expect(getDocuments.mock.calls.some((c) => c[1]['pagination.page_token'] === 't1')).toBe(false)
    expect(result.current.hasNextPage).toBe(false)
  })

  it('exposes a failed reload as the error, with no rows left to show', async () => {
    serve({ [NAME_ASC]: docs })
    const { result, rerender } = render()
    await waitFor(() => expect(keys(result)).toContain('doc:d3'))

    getDocuments.mockRejectedValue(new Error('boom'))
    rerender({ s: { sort: 'name', dir: 'desc' }, w: WS })
    await waitFor(() => expect(result.current.error).not.toBeNull())
    expect(result.current.items.filter((i) => i.kind === 'file')).toEqual([])
    expect(result.current.isReloading).toBe(false)
  })
})

describe('failures', () => {
  it.each([
    [404, 'not-found'],
    [400, 'not-found'],
    [403, 'forbidden'],
  ])('a folder that answers %i is %s, and nothing is listed', async (status, kind) => {
    getFolder.mockRejectedValue({ response: { status } })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.folderFailure).toBe(kind))
    await act(async () => {})
    expect(getDocuments).not.toHaveBeenCalled()
    expect(getFolders).not.toHaveBeenCalledWith(WS, 'f1', QUIET) // its children are not listed either
    expect(getFolder).toHaveBeenCalledTimes(1) // a missing folder will not start existing on a retry
    expect(result.current.folder).toBeUndefined()
    expect(result.current.items).toEqual([])
    expect(result.current.folders).toEqual([])
    expect(result.current.error).toBeNull()
    expect(result.current.folderSettled).toBe(true)
    expect(result.current.isAncestorsLoading).toBe(false)
    expect(result.current.isLoading).toBe(false)
  })

  it('a folder of another workspace is not found', async () => {
    getFolder.mockResolvedValue({ ...folder('f1', 'Elsewhere', { workspace_id: 'other' }), ancestors: [] })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.folderFailure).toBe('not-found'))
    await act(async () => {})
    expect(getDocuments).not.toHaveBeenCalled()
    expect(getFolders).not.toHaveBeenCalledWith(WS, 'f1', QUIET)
    // Its name, children and ancestors are not shown either.
    expect(result.current.folder).toBeUndefined()
    expect(result.current.cwdName).toBe('')
    expect(result.current.items).toEqual([])
    expect(result.current.folders).toEqual([])
    expect(result.current.error).toBeNull()
  })

  it('a folder server error is not a failure state: the list still loads and the error is exposed', async () => {
    getFolder.mockRejectedValue({ response: { status: 500 } })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(getFolder).toHaveBeenCalledTimes(3) // a transient error is retried twice
    expect(result.current.folderFailure).toBeNull()
    await waitFor(() => expect(getDocuments).toHaveBeenCalled())
  })

  it.each([
    [404, 'not-found'],
    [403, 'forbidden'],
  ])('a workspace that answers %i is %s, without retrying', async (status, kind) => {
    getWorkspace.mockRejectedValue({ response: { status } })
    const { result } = render()
    await waitFor(() => expect(result.current.workspaceFailure).toBe(kind))
    expect(getWorkspace).toHaveBeenCalledTimes(1)
    expect(result.current.workspace).toBeUndefined()
  })

  it('asks for the workspace with the client\'s own error toast off: the page words a failure itself', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.workspace?.name).toBe('Acme'))
    expect(getWorkspace).toHaveBeenCalledWith(WS, QUIET)
  })

  it('lists nothing once the workspace is known to be unavailable', async () => {
    let release: (v: Folder[]) => void = () => {}
    getFolders.mockReturnValue(new Promise<Folder[]>((r) => (release = r)))
    getWorkspace.mockRejectedValue({ response: { status: 404 } })
    const { result } = render()
    await waitFor(() => expect(result.current.workspaceFailure).toBe('not-found'))
    await act(async () => release([ROOT, NDA]))
    await waitFor(() => expect(result.current.rootFolder?.id).toBe('root'))
    expect(getDocuments).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
  })

  it('exposes a document list error and retries it', async () => {
    getDocuments.mockRejectedValueOnce({ response: { status: 500 } })
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(result.current.isLoading).toBe(false)
    getDocuments.mockResolvedValue(page([doc('d9', 'z.pdf')]))
    act(() => result.current.refetch())
    await waitFor(() => expect(keys(result)).toContain('doc:d9'))
    expect(result.current.error).toBeNull()
  })
})

describe('paging', () => {
  it('follows the cursor, keeping the sort, and appends the next page after the folders', async () => {
    getDocuments
      .mockResolvedValueOnce(page([doc('d1', 'a.pdf')], 'T1'))
      .mockResolvedValueOnce(page([doc('d2', 'b.pdf')], ''))
    const { result } = render({ sort: 'size' })
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))
    expect(keys(result)).toEqual(['folder:nda', 'doc:d1'])

    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2']))
    expect(getDocuments.mock.calls[1][1]).toMatchObject({
      folder_id: 'root',
      sort_by: 'size_bytes',
      'pagination.page_token': 'T1',
      'pagination.page_size': '100',
    })
    expect(result.current.hasNextPage).toBe(false)
  })
})

describe('the ancestors (the server does not send them)', () => {
  const tree = () => ({
    a: folder('a', 'A', { parent_folder_id: 'root' }),
    b: folder('b', 'B', { parent_folder_id: 'a' }),
    c: folder('c', 'C', { parent_folder_id: 'b' }),
  })

  it('walks the parent chain: outermost first, the root folder dropped, the Up target is the parent', async () => {
    serveFolders(tree())
    const { result } = render({ folder: 'c' })
    expect(result.current.isAncestorsLoading).toBe(true)
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b']))
    expect(result.current.parentId).toBe('b')
    expect(result.current.isAncestorsLoading).toBe(false)
    // The open folder, then each parent once; the root folder is never requested.
    expect(folderIdsRequested().sort()).toEqual(['a', 'b', 'c'])
  })

  it('stops at a parentless folder that is not the root folder', async () => {
    serveFolders({ ...tree(), a: folder('a', 'A') })
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b']))
  })

  it('has no ancestors and no walk when the parent is the root folder or there is none', async () => {
    serveFolders(tree())
    const { result } = render({ folder: 'a' })
    await waitFor(() => expect(result.current.folder?.id).toBe('a'))
    await waitFor(() => expect(result.current.isAncestorsLoading).toBe(false))
    expect(result.current.ancestors).toEqual([])
    expect(result.current.parentId).toBeNull() // Up goes to the workspace root
    expect(getFolder).toHaveBeenCalledTimes(1)
  })

  it('reads the legacy parent_id too', async () => {
    serveFolders({ b: folder('b', 'B', { parent_id: 'a' }), a: folder('a', 'A') })
    const { result } = render({ folder: 'b' })
    await waitFor(() => expect(result.current.parentId).toBe('a'))
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a']))
  })

  it('a step that fails ends the walk with what was gathered, and the page stays usable', async () => {
    getFolder.mockImplementation(async (id: string) => {
      if (id === 'a') throw { response: { status: 500 } }
      return { ...tree()[id as 'b' | 'c'] }
    })
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['b']))
    expect(result.current.parentId).toBe('b')
    expect(result.current.isAncestorsLoading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.folderFailure).toBeNull()
    await waitFor(() => expect(keys(result)).toEqual(['doc:d1', 'doc:d2']))
  })

  it('a first step that fails leaves no ancestors but keeps the parent for Up', async () => {
    getFolder.mockImplementation(async (id: string) => {
      if (id === 'b') throw { response: { status: 403 } }
      return { ...tree()[id as 'c'] }
    })
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.isAncestorsLoading).toBe(false))
    expect(result.current.ancestors).toEqual([])
    expect(result.current.parentId).toBe('b')
    expect(result.current.folderFailure).toBeNull()
    expect(result.current.error).toBeNull()
  })

  it('stops at a folder of another workspace and does not show it', async () => {
    serveFolders({ ...tree(), b: folder('b', 'B', { parent_folder_id: 'a', workspace_id: 'other' }) })
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.isAncestorsLoading).toBe(false))
    expect(result.current.ancestors).toEqual([])
    expect(folderIdsRequested()).not.toContain('a')
  })

  it('stops at a loop in the chain', async () => {
    serveFolders({
      b: folder('b', 'B', { parent_folder_id: 'a' }),
      a: folder('a', 'A', { parent_folder_id: 'b' }),
    })
    const { result } = render({ folder: 'b' })
    await waitFor(() => expect(result.current.ancestors.map((x) => x.id)).toEqual(['a']))
    expect(getFolder).toHaveBeenCalledTimes(2)
  })

  it('stops after 32 ancestors', async () => {
    const chain: Record<string, Folder> = {}
    for (let i = 0; i < 40; i++) chain[`n${i}`] = folder(`n${i}`, `N${i}`, i > 0 ? { parent_folder_id: `n${i - 1}` } : {})
    serveFolders(chain)
    const { result } = render({ folder: 'n39' })
    await waitFor(() => expect(result.current.ancestors).toHaveLength(32))
    // The nearest 32, outermost first.
    expect(result.current.ancestors[0].id).toBe('n7')
    expect(result.current.ancestors[31].id).toBe('n38')
    expect(result.current.parentId).toBe('n38')
    expect(getFolder).toHaveBeenCalledTimes(33)
  })

  it('goes one folder deeper without asking again for the ancestors already cached', async () => {
    serveFolders({ ...tree(), d: folder('d', 'D', { parent_folder_id: 'c' }) })
    const { result, rerender } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b']))
    expect(getFolder).toHaveBeenCalledTimes(3)

    rerender({ s: { folder: 'd' }, w: WS })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b', 'c']))
    expect(getFolder).toHaveBeenCalledTimes(4) // only d itself
  })

  it('a document write refreshes the open folder only, not the chain above it', async () => {
    serveFolders(tree())
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b']))
    expect(getFolder).toHaveBeenCalledTimes(3)

    await act(async () => {
      await invalidateDocuments(client, { workspaceId: WS, folderId: 'c' })
    })
    await waitFor(() => expect(folderIdsRequested().filter((id) => id === 'c')).toHaveLength(2)) // the count moved
    await act(async () => {})
    // The parents were not asked for again.
    expect(folderIdsRequested().filter((id) => id === 'b')).toHaveLength(1)
    expect(folderIdsRequested().filter((id) => id === 'a')).toHaveLength(1)
    expect(getFolder).toHaveBeenCalledTimes(4)
    expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b'])
  })

  it('walks the new parent when the open folder was moved, whatever refreshed it', async () => {
    serveFolders({ ...tree(), x: folder('x', 'X', { parent_folder_id: 'root' }) })
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['a', 'b']))

    // `c` now sits under `x`; only the folder detail is refreshed (not the chain key).
    serveFolders({ ...tree(), x: folder('x', 'X', { parent_folder_id: 'root' }), c: folder('c', 'C', { parent_folder_id: 'x' }) })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['folder'] })
    })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.id)).toEqual(['x']))
    expect(result.current.parentId).toBe('x')
  })

  it('shows no root crumb and no Up target while the top-level list failed', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (!parentId) throw { response: { status: 500 } }
      return []
    })
    serveFolders({ ...tree(), a: folder('a', 'A', { parent_folder_id: 'root' }) })
    const { result } = render({ folder: 'a' })
    await waitFor(() => expect(result.current.folder?.id).toBe('a'))
    await waitFor(() => expect(result.current.error).toBeTruthy()) // the top-level list's
    expect(result.current.parentId).toBeNull() // 'root' is not known to be the root folder
    // ...so null does not mean "the workspace root": Up must not use it (see useExplorerHistory).
    expect(result.current.parentKnown).toBe(false)
    expect(result.current.ancestors).toEqual([])
    expect(result.current.isAncestorsLoading).toBe(false)
    expect(getFolder).toHaveBeenCalledTimes(1) // no walk
  })

  it('a folder with no parent of its own needs no root to tell its Up target: it is the workspace root, whatever the top-level list did', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (!parentId) throw { response: { status: 500 } }
      return []
    })
    serveFolders({ ...tree(), a: folder('a', 'A') })
    const { result } = render({ folder: 'a' })
    await waitFor(() => expect(result.current.folder?.id).toBe('a'))
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(result.current.parentId).toBeNull()
    expect(result.current.parentKnown).toBe(true)
  })

  it('knows the Up target once the top-level list has loaded, for a parent that is a folder and for one that is the root', async () => {
    serveFolders({ ...tree(), a: folder('a', 'A', { parent_folder_id: 'root' }), n: folder('n', 'N', { parent_folder_id: 'a' }) })
    const direct = render({ folder: 'a' })
    await waitFor(() => expect(direct.result.current.folder?.id).toBe('a'))
    await waitFor(() => expect(direct.result.current.parentKnown).toBe(true))
    expect(direct.result.current.parentId).toBeNull() // the root folder: the workspace root
    direct.unmount()

    const nested = render({ folder: 'n' })
    await waitFor(() => expect(nested.result.current.parentId).toBe('a'))
    expect(nested.result.current.parentKnown).toBe(true)
  })

  it('shows no server-sent root crumb while the top-level list failed', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (!parentId) throw { response: { status: 500 } }
      return []
    })
    getFolder.mockResolvedValue({ ...folder('f2', 'Deep', { parent_folder_id: 'A' }), ancestors: [ROOT, folder('A', 'A')] })
    const { result } = render({ folder: 'f2' })
    await waitFor(() => expect(result.current.folder?.id).toBe('f2'))
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(result.current.ancestors).toEqual([])
    expect(result.current.parentId).toBeNull()
  })

  it('a folder rename refreshes the chain', async () => {
    serveFolders(tree())
    const { result } = render({ folder: 'c' })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.name)).toEqual(['A', 'B']))

    // `a` is renamed (from another tab, or before this view opened): the next read says so.
    serveFolders({ ...tree(), a: folder('a', 'A renamed', { parent_folder_id: 'root' }) })
    const rename = renderHook(() => useRenameFolder(), { wrapper })
    await act(async () => {
      rename.result.current.mutate({ folderId: 'a', name: 'A renamed' })
    })
    await waitFor(() => expect(result.current.ancestors.map((a) => a.name)).toEqual(['A renamed', 'B']))
    expect(updateFolder).toHaveBeenCalledWith('a', { name: 'A renamed' }, QUIET)
  })

  it('does not decide the Up target before the top-level list says which folder is the root', async () => {
    const roots = deferred<Folder[]>()
    getFolders.mockImplementation((_ws: string, parentId?: string) => (parentId ? Promise.resolve([]) : roots.promise))
    serveFolders({ ...tree(), a: folder('a', 'A', { parent_folder_id: 'root' }) })
    const { result } = render({ folder: 'a' })
    await waitFor(() => expect(result.current.folder?.id).toBe('a'))
    expect(result.current.parentId).toBeNull() // 'root' now would send Up to the root folder as if it were a subfolder
    expect(result.current.isAncestorsLoading).toBe(true)
    await act(async () => roots.resolve([ROOT, NDA]))
    await waitFor(() => expect(result.current.isAncestorsLoading).toBe(false))
    expect(result.current.parentId).toBeNull()
    expect(result.current.ancestors).toEqual([])
  })

  it('is not loading at the workspace root', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.isAncestorsLoading).toBe(false)
  })
})

describe('the child folders wait for the open folder', () => {
  it('are not requested until the folder answered, then are', async () => {
    const detail = deferred<Folder>()
    getFolder.mockReturnValue(detail.promise)
    children.f1 = [folder('g1', 'Sub')]
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.isFoldersLoading).toBe(false))
    await act(async () => {})
    expect(getFolders).not.toHaveBeenCalledWith(WS, 'f1', QUIET)
    expect(result.current.isLoading).toBe(true)

    await act(async () => detail.resolve(folder('f1', 'Q3')))
    await waitFor(() => expect(keys(result)).toEqual(['folder:g1', 'doc:d1', 'doc:d2']))
    expect(getFolders).toHaveBeenCalledWith(WS, 'f1', QUIET)
  })

  it('a garbage folder id raises no request for it besides the folder read itself', async () => {
    getFolder.mockRejectedValue({ response: { status: 400 } })
    const { result } = render({ folder: 'garbage' })
    await waitFor(() => expect(result.current.folderFailure).toBe('not-found'))
    await act(async () => {})
    expect(getFolders.mock.calls.map((c) => c[1])).toEqual([undefined, 'root']) // the top level's two lists, nothing of the garbage id
    expect(getDocuments).not.toHaveBeenCalled()
  })
})

describe('a folder that stops being available', () => {
  it('drops the rows it had cached and the next page, once the folder answers 404', async () => {
    getDocuments.mockResolvedValue(page([doc('d1', 'a.pdf'), doc('d2', 'b.pdf')], 'T1'))
    children.f1 = [folder('g1', 'Sub')]
    getFolder.mockResolvedValue(folder('f1', 'Q3'))
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(keys(result)).toEqual(['folder:g1', 'doc:d1', 'doc:d2']))
    expect(result.current.hasNextPage).toBe(true)

    // The folder was deleted elsewhere; its detail is refreshed and now says so.
    getFolder.mockRejectedValue({ response: { status: 404 } })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['folder'] })
    })
    await waitFor(() => expect(result.current.folderFailure).toBe('not-found'))
    expect(result.current.items).toEqual([])
    expect(result.current.folders).toEqual([])
    expect(result.current.hasNextPage).toBe(false)
    expect(result.current.isFetchingNextPage).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.isLoading).toBe(false)
    act(() => result.current.fetchNextPage())
    await act(async () => {})
    expect(getDocuments).toHaveBeenCalledTimes(1)
  })

  it('does the same when the workspace becomes unavailable', async () => {
    getDocuments.mockResolvedValue(page([doc('d1', 'a.pdf')], 'T1'))
    const { result } = render()
    await waitFor(() => expect(keys(result)).toContain('doc:d1'))

    getWorkspace.mockRejectedValue({ response: { status: 403 } })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['workspace'] })
    })
    await waitFor(() => expect(result.current.workspaceFailure).toBe('forbidden'))
    expect(result.current.items).toEqual([])
    expect(result.current.folders).toEqual([])
    expect(result.current.totalCount).toBe(0)
    expect(result.current.hasNextPage).toBe(false)
  })
})

describe('folderSettled (what Up waits for)', () => {
  it('is true when no folder is open', async () => {
    const { result } = render()
    expect(result.current.folderSettled).toBe(true)
  })

  it('is false while the folder loads, true once it opened', async () => {
    const detail = deferred<Folder>()
    getFolder.mockReturnValue(detail.promise)
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(getFolder).toHaveBeenCalled())
    expect(result.current.folderSettled).toBe(false)
    await act(async () => detail.resolve(folder('f1', 'Q3')))
    await waitFor(() => expect(result.current.folderSettled).toBe(true))
    expect(result.current.folder?.id).toBe('f1')
  })

  it('is true after a classified failure', async () => {
    getFolder.mockRejectedValue({ response: { status: 403 } })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.folderFailure).toBe('forbidden'))
    expect(result.current.folderSettled).toBe(true)
  })

  it('is true after an unclassified error, once the retries are spent', async () => {
    getFolder.mockRejectedValue({ response: { status: 500 } })
    const { result } = render({ folder: 'f1' })
    expect(result.current.folderSettled).toBe(false)
    await waitFor(() => expect(result.current.folderSettled).toBe(true))
    expect(result.current.folderFailure).toBeNull()
    expect(result.current.folder).toBeUndefined()
  })
})

describe('a page that comes back empty with more to read', () => {
  it('reads on until rows appear, staying in the loading state (no empty-state flash)', async () => {
    children = { root: [ROOT] } // no folders shown: the list would look empty
    const second = deferred<ReturnType<typeof page>>()
    getDocuments
      .mockResolvedValueOnce(page([], 'T1'))
      .mockImplementationOnce(() => second.promise)
    const seen: { isLoading: boolean; items: number }[] = []
    const { result } = renderHook(
      () => {
        const d = useExplorerData(WS, {})
        seen.push({ isLoading: d.isLoading, items: d.items.length })
        return d
      },
      { wrapper },
    )
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(getDocuments.mock.calls[1][1]).toMatchObject({ 'pagination.page_token': 'T1' })
    expect(result.current.isLoading).toBe(true)

    await act(async () => second.resolve(page([doc('d7', 'late.pdf')])))
    await waitFor(() => expect(keys(result)).toEqual(['doc:d7']))
    expect(result.current.isLoading).toBe(false)
    // Never "not loading and nothing to show" on the way.
    expect(seen.filter((x) => !x.isLoading && x.items === 0)).toEqual([])
  })

  it('keeps reading through several empty pages and stops when the pages end', async () => {
    children = { root: [ROOT] }
    getDocuments
      .mockResolvedValueOnce(page([], 'T1'))
      .mockResolvedValueOnce(page([], 'T2'))
      .mockResolvedValueOnce(page([], ''))
    const { result } = render()
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.items).toEqual([])
    expect(result.current.hasNextPage).toBe(false)
    await act(async () => {})
    expect(getDocuments).toHaveBeenCalledTimes(3)
  })

  it('does not read on while folders are showing (the list is not empty)', async () => {
    getDocuments.mockResolvedValue(page([], 'T1'))
    const { result } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    await act(async () => {})
    expect(keys(result)).toEqual(['folder:nda'])
    expect(getDocuments).toHaveBeenCalledTimes(1)
    expect(result.current.hasNextPage).toBe(true)
  })

  it('does not loop on a failed read: the error shows and the retry is the caller\'s', async () => {
    children = { root: [ROOT] }
    getDocuments.mockResolvedValueOnce(page([], 'T1')).mockRejectedValue({ response: { status: 500 } })
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    await act(async () => {})
    expect(getDocuments).toHaveBeenCalledTimes(2)
    expect(result.current.isLoading).toBe(false)
  })
})

describe('other behaviours', () => {
  it('lists the files in order, a repeated row only once (the first one stays)', async () => {
    const first = doc('d2', 'first.pdf')
    getDocuments
      .mockResolvedValueOnce(page([doc('d1', 'a.pdf'), first], 'T1'))
      .mockResolvedValueOnce(page([doc('d2', 'again.pdf'), doc('d3', 'c.pdf')]))
    const { result } = render()
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2', 'doc:d3']))
    const file = result.current.items.find((i) => i.key === 'doc:d2')
    expect(file?.kind === 'file' && file.doc).toBe(first)
  })

  it('fetchNextPage does nothing without a next page, or while one is already coming', async () => {
    const second = deferred<ReturnType<typeof page>>()
    getDocuments.mockResolvedValueOnce(page([doc('d1', 'a.pdf')])).mockImplementation(() => second.promise)
    const { result } = render()
    await waitFor(() => expect(keys(result)).toContain('doc:d1'))
    act(() => result.current.fetchNextPage()) // no next page
    await act(async () => {})
    expect(getDocuments).toHaveBeenCalledTimes(1)

    client.clear()
    getDocuments.mockReset().mockResolvedValueOnce(page([doc('d1', 'a.pdf')], 'T1')).mockImplementation(() => second.promise)
    const again = render()
    await waitFor(() => expect(again.result.current.hasNextPage).toBe(true))
    act(() => again.result.current.fetchNextPage())
    await waitFor(() => expect(again.result.current.isFetchingNextPage).toBe(true))
    act(() => again.result.current.fetchNextPage())
    act(() => again.result.current.fetchNextPage())
    await act(async () => second.resolve(page([doc('d2', 'b.pdf')])))
    expect(getDocuments).toHaveBeenCalledTimes(2)
  })

  it('a workspace server error is not a failure state: the list still loads', async () => {
    getWorkspace.mockRejectedValue({ response: { status: 500 } })
    const { result } = render()
    await waitFor(() => expect(keys(result)).toEqual(['folder:nda', 'doc:d1', 'doc:d2']))
    expect(result.current.workspaceFailure).toBeNull()
    expect(getWorkspace).toHaveBeenCalledTimes(3) // retried twice
  })

  it('a workspace server error is the list\'s error once the retries are spent, so the list offers Retry', async () => {
    const boom = { response: { status: 500 } }
    getWorkspace.mockRejectedValue(boom)
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBe(boom))
    expect(result.current.workspaceFailure).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  it('refetch retries the failed workspace read too, and the error goes with it', async () => {
    getWorkspace.mockRejectedValue({ response: { status: 500 } })
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(getWorkspace).toHaveBeenCalledTimes(3)

    getWorkspace.mockResolvedValue({ id: WS, name: 'Acme' })
    act(() => result.current.refetch())
    await waitFor(() => expect(result.current.error).toBeNull())
    expect(getWorkspace).toHaveBeenCalledTimes(4)
    expect(result.current.cwdName).toBe('Acme')
  })

  it('a workspace that failed to refresh behind data already on screen is not an error: the name is still known', async () => {
    const { result } = render()
    await waitFor(() => expect(result.current.cwdName).toBe('Acme'))

    getWorkspace.mockRejectedValue({ response: { status: 500 } })
    await act(async () => {
      await client.refetchQueries({ queryKey: ['workspace', WS] })
    })
    await waitFor(() => expect(getWorkspace).toHaveBeenCalledTimes(4)) // 1 + a refetch retried twice
    expect(result.current.error).toBeNull()
    expect(result.current.cwdName).toBe('Acme')
  })

  it('a classified workspace failure is still no error (the page shows its own state)', async () => {
    getWorkspace.mockRejectedValue({ response: { status: 403 } })
    const { result } = render()
    await waitFor(() => expect(result.current.workspaceFailure).toBe('forbidden'))
    expect(result.current.error).toBeNull()
  })

  it('a documents 403 is an error to show, not a classified failure', async () => {
    getDocuments.mockRejectedValue({ response: { status: 403 } })
    const { result } = render()
    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(result.current.workspaceFailure).toBeNull()
    expect(result.current.folderFailure).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  it('shows the top-level list error when a folder is open', async () => {
    getFolders.mockImplementation(async (_ws: string, parentId?: string) => {
      if (!parentId) throw { response: { status: 500 } }
      return []
    })
    const { result } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.error).toBeTruthy())
  })

  it('re-sorts the folder names when the language changes', async () => {
    children = { root: [ROOT, folder('lat', 'a'), folder('arb', 'ب')] }
    const { result } = render()
    await waitFor(() => expect(keys(result).slice(0, 2)).toEqual(['folder:lat', 'folder:arb']))
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    await waitFor(() => expect(keys(result).slice(0, 2)).toEqual(['folder:arb', 'folder:lat']))
  })
})

describe('the result keeps its identity', () => {
  // The provider puts the result in a context value: a result rebuilt on every render would
  // rebuild the value too, and everything that reads it would re-render with it.
  it('across a render that changes nothing, whatever the state of the load', async () => {
    const { result, rerender } = render()
    const loading = result.current
    rerender({ s: {}, w: WS })
    expect(result.current).toBe(loading)

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const loaded = result.current
    expect(loaded).not.toBe(loading)
    rerender({ s: {}, w: WS })
    rerender({ s: {}, w: WS })
    expect(result.current).toBe(loaded)
  })

  it('and in a folder, with its ancestors found', async () => {
    serveFolders({ f1: { ...folder('f1', 'F1'), parent_folder_id: 'f0' }, f0: folder('f0', 'F0') })
    const { result, rerender } = render({ folder: 'f1' })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    await waitFor(() => expect(result.current.isAncestorsLoading).toBe(false))
    const settled = result.current
    rerender({ s: { folder: 'f1' }, w: WS })
    expect(result.current).toBe(settled)
  })

  it('and is a new one when something it holds changes', async () => {
    const { result, rerender } = render()
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    const before = result.current
    rerender({ s: { q: 'nda' }, w: WS })
    expect(result.current).not.toBe(before)
    expect(result.current.items).not.toBe(before.items)
  })
})
