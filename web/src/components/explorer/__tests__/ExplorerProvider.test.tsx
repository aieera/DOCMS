// The explorer's provider: the five hooks composed with the view state, Quick look, keyboard focus,
// the hidden file input and the dialogs, read through `useExplorer()`. The API modules and the
// uploader are mocked; the hooks, the router, the stores and the dialogs are real.

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import i18n from 'i18next'
import { useLayoutEffect, useContext, useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { DndRulesContext } from '@/components/explorer/dnd'
import { toFileItem, toFolderItem } from '@/components/explorer/explorerItem'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { useUploadStore } from '@/store/uploadStore'
import type { Document } from '@/types/api'
import foldersEn from '../../../../public/locales/en/folders.json'

import { ExplorerProvider, useExplorer, type ExplorerContextValue } from '../ExplorerProvider'
import { renderExplorerPage, renderWithExplorer, makeDoc, makeFolder } from './harness'

const documentsApi = vi.hoisted(() => ({
  getDocuments: vi.fn(),
  moveDocument: vi.fn(),
  deleteDocument: vi.fn(),
  createNote: vi.fn(),
}))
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
const capability = vi.hoisted(() => ({ sortByType: false }))

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: uploader.useUpload }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  return { ...actual, can: (cap: string) => (cap === 'files.sortByType' ? capability.sortByType : actual.can(cap as never)) }
})

const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/', document_count: 2 })
const NDAS = makeFolder({ id: 'nda', name: 'NDAs', document_count: 1 })
const CONTRACTS = makeFolder({ id: 'contracts', name: 'Contracts' })
const D1 = makeDoc({ id: 'd1', title: 'plan.pdf' })
const D2 = makeDoc({ id: 'd2', title: 'notes.pdf' })
const page = (documents: Document[]) => ({ documents, pagination: { next_page_token: '' } })

/** What the probe last saw from `useExplorer()`: the hooks' results of the latest commit. */
let ex: ExplorerContextValue

/** A list region with one focusable element per visible item, painted the way the real lists do. */
function Probe() {
  const value = useExplorer()
  const { listRef, visibleItems } = value
  useLayoutEffect(() => {
    ex = value
  })
  return (
    <div ref={listRef} tabIndex={-1} data-testid="list">
      {visibleItems.map((item) => (
        <div key={item.key} tabIndex={-1} data-explorer-key={item.key}>
          {item.name}
        </div>
      ))}
      <input id="explorer-search" aria-label="Search" />
    </div>
  )
}

/** The page under the real provider, once its items have loaded. */
async function mountPage(url = '/workspaces/ws-1', ui = <Probe />) {
  const view = await renderExplorerPage(ui, { url })
  await waitFor(() => expect(ex?.data.isLoading).toBe(false))
  return view
}

const act_ = (fn: () => void) => act(async () => fn())
const search = (r: { router: { state: { location: { search: unknown } } } }) => r.router.state.location.search

beforeAll(() => {
  // The new-folder dialog reads its copy from the `folders` namespace, which the test setup does not load.
  i18n.addResourceBundle('en', 'folders', foldersEn, true, true)
})

beforeEach(() => {
  ex = undefined as never
  capability.sortByType = false
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), uploader.uploadFiles, uploader.useUpload]) fn.mockReset()
  for (const fn of [...Object.values(notify), ...Object.values(toast)]) fn.mockReset()
  documentsApi.getDocuments.mockResolvedValue(page([D1, D2]))
  documentsApi.moveDocument.mockResolvedValue({})
  workspacesApi.getWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Acme', document_count: 2, member_count: 1, created_at: '2026-01-01T00:00:00Z' })
  workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT, NDAS, CONTRACTS]))
  workspacesApi.getFolder.mockImplementation(async (id: string) => ({ ...[ROOT, NDAS, CONTRACTS].find((f) => f.id === id)! }))
  workspacesApi.updateFolder.mockResolvedValue({})
  uploader.useUpload.mockReturnValue({ uploadFiles: uploader.uploadFiles })
  useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
  useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
  vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.setState({ user: null })
})

describe('useExplorer', () => {
  it('throws outside the provider', () => {
    // React logs the render error, and jsdom reports it as an uncaught one: neither is the test's news.
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {})
    const swallow = (e: ErrorEvent) => e.preventDefault()
    window.addEventListener('error', swallow)
    function Bare() {
      useExplorer()
      return null
    }
    try {
      expect(() => render(<Bare />)).toThrow('useExplorer must be used inside an ExplorerProvider')
    } finally {
      window.removeEventListener('error', swallow)
      silence.mockRestore()
    }
  })
})

describe('what the provider composes', () => {
  it('lists the folders then the files of the open folder, and hands the same context to every reader', async () => {
    await mountPage()
    expect(ex.workspaceId).toBe('ws-1')
    expect(ex.data.items.map((i) => i.key)).toEqual(['folder:contracts', 'folder:nda', 'doc:d1', 'doc:d2'])
    expect(ex.visibleItems).toBe(ex.data.items)
    expect(ex.data.cwdId).toBe('root')
    expect(ex.writable).toBe(true)
    // The list is painted from the context, through the shared list ref.
    expect(screen.getByTestId('list')).toBe(ex.listRef.current)
    expect(screen.getByText('plan.pdf')).toBeInTheDocument()
  })

  // The viewer's Back and an upload's "open folder" link to `doc.folder_id`, which for a file at the
  // top level is the root folder: that link is the top level, for everything that reads the location.
  it('reads a link to the root folder as the top level', async () => {
    await mountPage('/workspaces/ws-1?folder=root')
    await waitFor(() => expect(ex.search.folder).toBeUndefined())
    expect(ex.data.folder).toBeUndefined()
    expect(ex.data.cwdId).toBe('root')
    expect(ex.history.canUp).toBe(false)
    expect(ex.data.items.map((i) => i.key)).toEqual(['folder:contracts', 'folder:nda', 'doc:d1', 'doc:d2'])
  })

  it('reads the search the route gives it, validated', async () => {
    await mountPage('/workspaces/ws-1?q=nda&sort=bogus&dir=desc')
    expect(ex.search).toEqual({ q: 'nda', dir: 'desc' })
    expect(ex.view).toMatchObject({ sort: 'name', dir: 'desc' })
  })

  it('manage is the owner or admin role', async () => {
    const { unmount } = await mountPage()
    expect(ex.manage).toBe(true)
    unmount()
    useAuthStore.setState({ user: { id: 'u-2', role: 'admin' } as never })
    const second = await mountPage()
    expect(ex.manage).toBe(true)
    second.unmount()
    useAuthStore.setState({ user: { id: 'u-3', role: 'member' } as never })
    await mountPage()
    expect(ex.manage).toBe(false)
  })

  it('uploads into the open folder through one uploader', async () => {
    await mountPage()
    expect(uploader.useUpload).toHaveBeenLastCalledWith('ws-1', 'root')
    expect(uploader.useUpload.mock.calls.every((c) => c[1] === undefined || c[1] === 'root')).toBe(true)
  })

  it('and into a subfolder when one is open', async () => {
    await mountPage('/workspaces/ws-1?folder=nda')
    expect(uploader.useUpload).toHaveBeenLastCalledWith('ws-1', 'nda')
  })

  it('reads the folder selection in the same order the lists show', async () => {
    await mountPage()
    act(() => ex.selection.selectAll())
    expect(ex.selection.selectedItems.map((i) => i.key)).toEqual(['folder:contracts', 'folder:nda', 'doc:d1', 'doc:d2'])
  })

  it('hands the drag-and-drop rules to the drop targets: the drag in flight, the open and root folders and the role', async () => {
    let rules: { activeDrag: unknown; cwdId: string | null; rootFolderId: string | null; manage: boolean } | undefined
    function Rules() {
      const current = useContext(DndRulesContext)
      useLayoutEffect(() => {
        rules = current
      })
      return null
    }
    await mountPage('/workspaces/ws-1', <><Probe /><Rules /></>)
    expect(rules).toEqual({ activeDrag: null, cwdId: 'root', rootFolderId: 'root', manage: true })
    const item = ex.data.items[2]
    act(() => ex.dnd.onDragStart({ active: { id: item.key, data: { current: { key: item.key, kind: 'doc', id: item.id, label: item.name } } } } as never))
    expect(rules).toEqual({ activeDrag: { items: [item], label: 'plan.pdf', count: 1 }, cwdId: 'root', rootFolderId: 'root', manage: true })
  })
})

describe('the context value keeps its identity', () => {
  // Everything that reads the context re-renders when its value is a new object: an upload tick,
  // or a render of the page that changed nothing, must not rebuild it.
  it('through the upload store, and through a render of the provider that changes nothing', async () => {
    const actual = await vi.importActual<typeof import('@/hooks/useUpload')>('@/hooks/useUpload')
    uploader.useUpload.mockImplementation(actual.useUpload)
    const r = await mountPage()
    await act(async () => {})
    const first = ex
    const providerRenders = uploader.useUpload.mock.calls.length

    const file = new File(['a'], 'a.pdf')
    act(() => useUploadStore.setState({ uploads: new Map() }))
    act(() => useUploadStore.getState().addUpload({ id: 'u1', file, progress: 0, status: 'pending' }))
    act(() => useUploadStore.getState().updateProgress('u1', 40))
    act(() => useUploadStore.getState().setStatus('u1', 'uploading'))
    expect(ex).toBe(first)
    // The provider did not even render: it asks the store for the actions it calls, not for the rows.
    expect(uploader.useUpload.mock.calls.length).toBe(providerRenders)

    expect(r.router.state.location.pathname).toBe('/workspaces/ws-1')
  })

  it('through a render of the provider whose props are the same', async () => {
    const same = {}
    let bump: () => void = () => {}
    function Host() {
      const [n, setN] = useState(0)
      useLayoutEffect(() => {
        bump = () => setN((v) => v + 1)
      })
      return (
        <ExplorerProvider workspaceId="ws-1" search={same}>
          <Probe />
          <p>{n}</p>
        </ExplorerProvider>
      )
    }
    await renderWithExplorer(<Host />)
    await waitFor(() => expect(ex?.data.isLoading).toBe(false))
    await act(async () => {})
    const first = ex
    const renders = uploader.useUpload.mock.calls.length
    act(() => bump())
    act(() => bump())
    expect(uploader.useUpload.mock.calls.length).toBeGreaterThan(renders)
    expect(ex).toBe(first)
    expect(ex.data).toBe(first.data)
    expect(ex.actions).toBe(first.actions)
    expect(ex.view).toBe(first.view)
  })

  it('and is a new one when something it holds changes', async () => {
    await mountPage()
    const first = ex
    act(() => ex.view.setPaneOpen(false))
    expect(ex).not.toBe(first)
    expect(ex.data).toBe(first.data)
    expect(ex.actions).toBe(first.actions)
  })
})

describe('items that a move is hiding', () => {
  it('leave the lists but not the selection or the drag: a failed move leaves both as they were', async () => {
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    await mountPage()
    const d1 = ex.data.items.find((i) => i.key === 'doc:d1')!
    act(() => ex.selection.selectOnly(d1.key))
    let moved: Promise<void> = Promise.resolve()
    act(() => { moved = ex.actions.move([d1], 'nda') })
    await waitFor(() => expect(ex.actions.movingKeys.has('doc:d1')).toBe(true))

    // Hidden from what is drawn, counted and walked...
    expect(ex.visibleItems.map((i) => i.key)).toEqual(['folder:contracts', 'folder:nda', 'doc:d2'])
    expect(screen.queryByText('plan.pdf')).not.toBeInTheDocument()
    // ...but not from the data, the selection or a drag.
    expect(ex.data.items.map((i) => i.key)).toContain('doc:d1')
    expect(ex.selection.selected.has('doc:d1')).toBe(true)
    act(() => ex.dnd.onDragStart({ active: { id: 'doc:d1', data: { current: { key: 'doc:d1', kind: 'doc', id: 'd1', label: 'plan.pdf' } } } } as never))
    expect(ex.dnd.activeDrag?.items).toEqual([d1])

    await act(async () => { finish(); await moved })
    await waitFor(() => expect(ex.actions.movingKeys.size).toBe(0))
  })

  it('keep the same list object while nothing is moving', async () => {
    await mountPage()
    const first = ex.visibleItems
    act(() => ex.selection.selectOnly('doc:d2'))
    expect(ex.visibleItems).toBe(first)
  })
})

describe('the view', () => {
  it('the mode and the pane are the persisted preferences', async () => {
    useUIStore.setState({ browserViewMode: 'grid', explorerPaneOpen: false })
    await mountPage()
    expect(ex.view).toMatchObject({ mode: 'grid', paneOpen: false })
    act(() => ex.view.setMode('list'))
    expect(useUIStore.getState().browserViewMode).toBe('list')
    expect(ex.view.mode).toBe('list')
    act(() => ex.view.setPaneOpen(true))
    expect(useUIStore.getState().explorerPaneOpen).toBe(true)
  })

  it('setPaneOpen(false) writes the preference', async () => {
    await mountPage()
    expect(ex.view.paneOpen).toBe(true)
    act(() => ex.view.setPaneOpen(false))
    expect(useUIStore.getState().explorerPaneOpen).toBe(false)
    expect(ex.view.paneOpen).toBe(false)
  })

  it('columns start at 1 until Tiles reports, and only whole columns count', async () => {
    await mountPage()
    expect(ex.view.columns).toBe(1)
    act(() => ex.view.setColumns(4))
    expect(ex.view.columns).toBe(4)
    act(() => ex.view.setColumns(0))
    expect(ex.view.columns).toBe(1)
    act(() => ex.view.setColumns(3.7))
    expect(ex.view.columns).toBe(3)
  })

  describe('setSort', () => {
    it('a new column takes its natural direction, the same column again flips it; the URL and the preference follow', async () => {
      const r = await mountPage()
      await act_(() => ex.view.setSort('size'))
      expect(search(r)).toEqual({ sort: 'size', dir: 'desc' })
      expect(r.router.state.location.searchStr).toBe('?sort=size&dir=desc')
      expect(useUIStore.getState().explorerSort).toEqual({ sort: 'size', dir: 'desc' })
      expect(ex.view).toMatchObject({ sort: 'size', dir: 'desc' })

      await act_(() => ex.view.setSort('size'))
      expect(search(r)).toEqual({ sort: 'size', dir: 'asc' })
      expect(useUIStore.getState().explorerSort).toEqual({ sort: 'size', dir: 'asc' })

      await act_(() => ex.view.setSort('name'))
      expect(search(r)).toEqual({ sort: 'name', dir: 'asc' })
      await act_(() => ex.view.setSort('modified'))
      expect(search(r)).toEqual({ sort: 'modified', dir: 'desc' })
    })

    it('Type changes nothing while the server cannot sort by it', async () => {
      const r = await mountPage()
      await act_(() => ex.view.setSort('type'))
      expect(search(r)).toEqual({})
      expect(useUIStore.getState().explorerSort).toEqual({ sort: 'name', dir: 'asc' })
      expect(ex.view.sort).toBe('name')
    })

    it('and sorts by it once it can', async () => {
      capability.sortByType = true
      const r = await mountPage()
      await act_(() => ex.view.setSort('type'))
      expect(search(r)).toEqual({ sort: 'type', dir: 'asc' })
      expect(useUIStore.getState().explorerSort).toEqual({ sort: 'type', dir: 'asc' })
    })

    it('replaces the history entry, and keeps the rest of the search', async () => {
      const r = await mountPage('/workspaces/ws-1?folder=nda&q=x')
      const before = r.router.history.length
      await act_(() => ex.view.setSort('size'))
      expect(r.router.history.length).toBe(before)
      expect(search(r)).toEqual({ folder: 'nda', q: 'x', sort: 'size', dir: 'desc' })
    })

    it('flips from the persisted preference when the URL names no sort', async () => {
      useUIStore.setState({ explorerSort: { sort: 'size', dir: 'desc' } })
      const r = await mountPage()
      expect(ex.view).toMatchObject({ sort: 'size', dir: 'desc' })
      await act_(() => ex.view.setSort('size'))
      expect(search(r)).toEqual({ sort: 'size', dir: 'asc' })
    })
  })

  describe('setQuery', () => {
    it('puts the query in the URL by replacing the entry, and an empty one takes it out', async () => {
      const r = await mountPage('/workspaces/ws-1?folder=nda')
      const before = r.router.history.length
      await act_(() => ex.view.setQuery('nda 2026'))
      expect(search(r)).toEqual({ folder: 'nda', q: 'nda 2026' })
      expect(ex.search.q).toBe('nda 2026')
      await act_(() => ex.view.setQuery(''))
      expect(search(r)).toEqual({ folder: 'nda' })
      expect(r.router.history.length).toBe(before)
    })
  })
})

describe('Quick look', () => {
  it('opening pushes ?doc=, and closing goes Back when this session opened it', async () => {
    const r = await mountPage('/workspaces/ws-1?folder=nda')
    const back = vi.spyOn(r.router.history, 'back')
    const before = r.router.history.length
    await act_(() => ex.quickLook('d1'))
    expect(search(r)).toEqual({ folder: 'nda', doc: 'd1' })
    expect(r.router.history.length).toBe(before + 1)
    await act_(() => ex.closeQuickLook())
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({ folder: 'nda' })
  })

  it('a document that was already open on arrival is replaced away, so Back never reopens it', async () => {
    const r = await mountPage('/workspaces/ws-1?doc=d1&folder=nda')
    const back = vi.spyOn(r.router.history, 'back')
    const before = r.router.history.length
    await act_(() => ex.closeQuickLook())
    expect(back).not.toHaveBeenCalled()
    expect(search(r)).toEqual({ folder: 'nda' })
    expect(r.router.history.length).toBe(before)
  })

  it('paging to another document replaces the entry, so one Back still closes it', async () => {
    const r = await mountPage()
    const before = r.router.history.length
    await act_(() => ex.quickLook('d1'))
    await act_(() => ex.quickLook('d2'))
    expect(search(r)).toEqual({ doc: 'd2' })
    expect(r.router.history.length).toBe(before + 1)
    const back = vi.spyOn(r.router.history, 'back')
    await act_(() => ex.closeQuickLook())
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({})
  })

  it('a document opened over one that came with the link is replaced too', async () => {
    const r = await mountPage('/workspaces/ws-1?doc=d1')
    const before = r.router.history.length
    await act_(() => ex.quickLook('d2'))
    expect(search(r)).toEqual({ doc: 'd2' })
    expect(r.router.history.length).toBe(before)
    const back = vi.spyOn(r.router.history, 'back')
    await act_(() => ex.closeQuickLook())
    expect(back).not.toHaveBeenCalled()
    expect(search(r)).toEqual({})
  })

  it('a double press opens one entry, and a double Escape closes it once', async () => {
    const r = await mountPage()
    const before = r.router.history.length
    // Two calls before the URL has had a render to follow them.
    await act(async () => {
      ex.quickLook('d1')
      ex.quickLook('d1')
    })
    expect(search(r)).toEqual({ doc: 'd1' })
    expect(r.router.history.length).toBe(before + 1)

    const back = vi.spyOn(r.router.history, 'back')
    const navigate = vi.spyOn(r.router, 'navigate')
    await act(async () => {
      ex.closeQuickLook()
      ex.closeQuickLook()
    })
    expect(back).toHaveBeenCalledTimes(1)
    expect(navigate).not.toHaveBeenCalled()
    expect(search(r)).toEqual({})
  })

  it('two openings in one tick make one entry, the last document shown', async () => {
    const r = await mountPage()
    const before = r.router.history.length
    await act(async () => {
      ex.quickLook('d1')
      ex.quickLook('d2')
    })
    expect(search(r)).toEqual({ doc: 'd2' })
    expect(r.router.history.length).toBe(before + 1)
  })

  it('a document opened after the browser closed the last one is a new entry of its own', async () => {
    const r = await mountPage()
    await act_(() => ex.quickLook('d1'))
    await act_(() => r.router.history.back())
    expect(search(r)).toEqual({})
    await act_(() => ex.quickLook('d2'))
    expect(search(r)).toEqual({ doc: 'd2' })
    const back = vi.spyOn(r.router.history, 'back')
    await act_(() => ex.closeQuickLook())
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({})
  })

  it('a close with nothing open does nothing', async () => {
    const r = await mountPage()
    const back = vi.spyOn(r.router.history, 'back')
    const before = r.router.history.length
    await act_(() => ex.closeQuickLook())
    expect(back).not.toHaveBeenCalled()
    expect(r.router.history.length).toBe(before)
  })

  it('follows the URL: a document that arrives by the browser\'s Forward is closed by a replace', async () => {
    const r = await mountPage()
    await act_(() => ex.quickLook('d1'))
    await act_(() => r.router.history.back())
    expect(search(r)).toEqual({})
    await act_(() => r.router.history.forward())
    expect(search(r)).toEqual({ doc: 'd1' })
    // It came from the browser, not from this session's push (that entry was left by the Back):
    // closing it must not pop another entry.
    const back = vi.spyOn(r.router.history, 'back')
    const before = r.router.history.length
    await act_(() => ex.closeQuickLook())
    expect(back).not.toHaveBeenCalled()
    expect(search(r)).toEqual({})
    expect(r.router.history.length).toBe(before)
  })

  it('once the browser has closed it, the next close does not go Back', async () => {
    const r = await mountPage()
    await act_(() => ex.quickLook('d1'))
    await act_(() => r.router.history.back())
    expect(search(r)).toEqual({})
    // Opened again by a link (a replace), then closed: nothing of the earlier session is left to pop.
    await act_(() => void r.router.navigate({ to: '.', search: { doc: 'd2' }, replace: true }))
    const back = vi.spyOn(r.router.history, 'back')
    await act_(() => ex.closeQuickLook())
    expect(back).not.toHaveBeenCalled()
    expect(search(r)).toEqual({})
  })

  it('a close in the window after the browser closed it, before the page has rendered that, does not go Back again', async () => {
    const r = await mountPage()
    await act_(() => ex.quickLook('d1'))
    const back = vi.spyOn(r.router.history, 'back')
    // The browser's Back (the first call) and an Escape that lands before React has seen the new URL:
    // the entry is gone already, and a second Back would leave the workspace.
    await act(async () => {
      r.router.history.back()
      ex.closeQuickLook()
    })
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({})
    // Nothing is left half-closed: the next opening is an entry of its own, and closes by Back.
    await act_(() => ex.quickLook('d2'))
    expect(search(r)).toEqual({ doc: 'd2' })
    await act_(() => ex.closeQuickLook())
    expect(back).toHaveBeenCalledTimes(2)
    expect(search(r)).toEqual({})
  })

  it('a close made while the commit that follows the browser\'s Back is still running does not go Back again either', async () => {
    let armed = false
    function ClosesInCommit() {
      const value = useExplorer()
      // A layout effect runs in the commit, before any passive effect.
      useLayoutEffect(() => {
        ex = value
        if (armed && value.search.doc === undefined) {
          armed = false
          value.closeQuickLook()
        }
      })
      return null
    }
    const r = await mountPage('/workspaces/ws-1', <ClosesInCommit />)
    await act_(() => ex.quickLook('d1'))
    const back = vi.spyOn(r.router.history, 'back')
    armed = true
    await act_(() => r.router.history.back())
    expect(armed).toBe(false)
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({})
  })

  it('a close in the same tick as the opening still closes it', async () => {
    const r = await mountPage()
    const before = r.router.history.length
    const back = vi.spyOn(r.router.history, 'back')
    await act(async () => {
      ex.quickLook('d1')
      ex.closeQuickLook()
    })
    expect(back).toHaveBeenCalledTimes(1)
    expect(search(r)).toEqual({})
    expect(r.router.history.length).toBe(before + 1)
  })
})

describe('openItem', () => {
  it('a file opens the full viewer', async () => {
    const r = await mountPage()
    const file = toFileItem(D1)
    await act_(() => ex.openItem(file))
    expect(r.router.state.location.pathname).toBe('/workspaces/ws-1/documents/d1')
  })

  it('a folder opens in the explorer: a new history entry for ?folder=, with the query and the document left behind', async () => {
    const r = await mountPage('/workspaces/ws-1?q=x&sort=size')
    await act_(() => ex.openItem(toFolderItem(NDAS)))
    expect(search(r)).toEqual({ folder: 'nda', sort: 'size' })
    await waitFor(() => expect(ex.data.cwdId).toBe('nda'))
    expect(ex.history.canBack).toBe(true)
  })

  it('with focusFirst, focus moves to the first item once the new folder has loaded', async () => {
    const inside = makeDoc({ id: 'inner', title: 'inner.pdf', folder_id: 'nda' })
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => page(params.folder_id === 'nda' ? [inside] : [D1, D2]))
    await mountPage()
    await act_(() => ex.openItem(toFolderItem(NDAS), { focusFirst: true }))
    await waitFor(() => expect(ex.data.cwdId).toBe('nda'))
    await waitFor(() => expect(screen.getByText('inner.pdf')).toHaveFocus())
  })

  it('without it, focus stays where it was', async () => {
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) =>
      page(params.folder_id === 'nda' ? [makeDoc({ id: 'inner', title: 'inner.pdf', folder_id: 'nda' })] : [D1, D2]),
    )
    await mountPage()
    const search_ = screen.getByLabelText('Search')
    search_.focus()
    await act_(() => ex.openItem(toFolderItem(NDAS)))
    await waitFor(() => expect(screen.getByText('inner.pdf')).toBeInTheDocument())
    expect(search_).toHaveFocus()
  })

  it('an empty folder has no item to focus: focus goes to the list region, not to the page, and the wish does not outlive it', async () => {
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => page(params.folder_id === 'nda' ? [] : [D1, D2]))
    const r = await mountPage()
    const field = screen.getByLabelText('Search')
    field.focus()
    await act_(() => ex.openItem(toFolderItem(NDAS), { focusFirst: true }))
    await waitFor(() => expect(ex.data.cwdId).toBe('nda'))
    await waitFor(() => expect(ex.data.isLoading).toBe(false))
    await waitFor(() => expect(screen.getByTestId('list')).toHaveFocus())
    // Leaving and coming back by another route does not replay it.
    field.focus()
    await act_(() => ex.history.go('contracts'))
    await waitFor(() => expect(ex.data.cwdId).toBe('contracts'))
    await act_(() => ex.history.go('nda'))
    await waitFor(() => expect(ex.data.cwdId).toBe('nda'))
    await waitFor(() => expect(ex.data.isLoading).toBe(false))
    expect(r.router.state.location.pathname).toBe('/workspaces/ws-1')
    expect(field).toHaveFocus()
  })

  it('a wish whose folder was left before it loaded does not replay when the folder is opened again', async () => {
    const inside = makeDoc({ id: 'inner', title: 'inner.pdf', folder_id: 'nda' })
    // The first request for the folder is slow; any later one is quick.
    let load: (v: unknown) => void = () => {}
    let asked = 0
    documentsApi.getDocuments.mockImplementation((_ws: string, params: Record<string, string>) =>
      params.folder_id !== 'nda' ? Promise.resolve(page([D1, D2]))
        : ++asked > 1 ? Promise.resolve(page([inside]))
        : new Promise((resolve) => { load = resolve }),
    )
    await mountPage()
    await act_(() => ex.openItem(toFolderItem(NDAS), { focusFirst: true }))
    await waitFor(() => expect(ex.data.cwdId).toBe('nda'))
    expect(ex.data.isLoading).toBe(true)
    // Gone before it loaded.
    await act_(() => ex.history.go('contracts'))
    await waitFor(() => expect(ex.data.cwdId).toBe('contracts'))
    await waitFor(() => expect(ex.data.isLoading).toBe(false))
    await act(async () => load(page([inside])))
    const field = screen.getByLabelText('Search')
    field.focus()
    await act_(() => ex.history.go('nda'))
    await waitFor(() => expect(screen.getByText('inner.pdf')).toBeInTheDocument())
    expect(field).toHaveFocus()
  })

  it('the folder that is already open moves nothing and leaves no wish behind', async () => {
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) =>
      page(params.folder_id === 'nda' ? [makeDoc({ id: 'inner', title: 'inner.pdf', folder_id: 'nda' })] : [D1, D2]),
    )
    const r = await mountPage('/workspaces/ws-1?folder=nda')
    const before = r.router.history.length
    await act_(() => ex.openItem(toFolderItem(NDAS), { focusFirst: true }))
    expect(r.router.history.length).toBe(before)
    // Later, the user goes elsewhere and back by hand: focus is not stolen.
    await act_(() => ex.history.go('contracts'))
    await waitFor(() => expect(ex.data.cwdId).toBe('contracts'))
    const field = screen.getByLabelText('Search')
    field.focus()
    await act_(() => ex.history.go('nda'))
    await waitFor(() => expect(screen.getByText('inner.pdf')).toBeInTheDocument())
    expect(field).toHaveFocus()
  })
})

describe('goUp', () => {
  const inside = makeDoc({ id: 'inner', title: 'inner.pdf', folder_id: 'nda' })
  const documentsByFolder = () =>
    documentsApi.getDocuments.mockImplementation(async (_ws: string, params: Record<string, string>) => page(params.folder_id === 'nda' ? [inside] : [D1, D2]))
  const ready = async () => {
    await waitFor(() => expect(ex.history.canUp).toBe(true))
  }

  it('goes up and, once the parent has loaded, focus lands on the folder just left', async () => {
    documentsByFolder()
    const r = await mountPage('/workspaces/ws-1?folder=nda')
    await ready()
    await act_(() => ex.goUp())
    await waitFor(() => expect(search(r)).toEqual({}))
    await waitFor(() => expect(screen.getByText('NDAs')).toHaveFocus())
  })

  it('is history.up() with nothing else for the Up button: it moves no focus', async () => {
    documentsByFolder()
    const r = await mountPage('/workspaces/ws-1?folder=nda')
    await ready()
    const field = screen.getByLabelText('Search')
    field.focus()
    await act_(() => ex.history.up())
    await waitFor(() => expect(search(r)).toEqual({}))
    await waitFor(() => expect(ex.data.isLoading).toBe(false))
    expect(field).toHaveFocus()
  })

  it('does nothing at the workspace root', async () => {
    const r = await mountPage()
    const before = r.router.history.length
    const field = screen.getByLabelText('Search')
    field.focus()
    await act_(() => ex.goUp())
    expect(r.router.history.length).toBe(before)
    expect(field).toHaveFocus()
  })

  it('does nothing while Up is not possible yet, and leaves no wish behind', async () => {
    documentsByFolder()
    let release: (v: unknown) => void = () => {}
    workspacesApi.getFolder.mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const r = await renderExplorerPage(<Probe />, { url: '/workspaces/ws-1?folder=nda' })
    await waitFor(() => expect(ex).toBeDefined())
    expect(ex.history.canUp).toBe(false)
    await act_(() => ex.goUp())
    expect(search(r)).toEqual({ folder: 'nda' })
    await act(async () => release({ ...NDAS }))
  })
})

describe('keyboard focus', () => {
  it('focusItem focuses the row or tile with that key', async () => {
    await mountPage()
    act(() => ex.focusItem('doc:d2'))
    expect(screen.getByText('notes.pdf')).toHaveFocus()
  })

  it('a key with a special character is found', async () => {
    documentsApi.getDocuments.mockResolvedValue(page([makeDoc({ id: 'we"ird\\id', title: 'odd.pdf' })]))
    await mountPage()
    act(() => ex.focusItem('doc:we"ird\\id'))
    expect(screen.getByText('odd.pdf')).toHaveFocus()
  })

  it('an item that is not painted is scrolled to by its index, then focused on the next frame', async () => {
    // The list paints only the first rows, as a virtualised one does until it is asked to scroll.
    function Windowed() {
      const value = useExplorer()
      const { listRef, visibleItems, registerScroller } = value
      const [painted, setPainted] = useState(2)
      useLayoutEffect(() => {
        ex = value
        registerScroller((index) => setPainted(index + 1))
        return () => registerScroller(null)
      }, [value, registerScroller])
      return (
        <div ref={listRef} tabIndex={-1}>
          {visibleItems.slice(0, painted).map((item) => (
            <div key={item.key} tabIndex={-1} data-explorer-key={item.key}>{item.name}</div>
          ))}
        </div>
      )
    }
    await mountPage('/workspaces/ws-1', <Windowed />)
    expect(screen.queryByText('notes.pdf')).not.toBeInTheDocument()
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
    act(() => ex.focusItem('doc:d2'))
    // Asked to scroll to index 3 (a folder, a folder, d1, d2); painted by that render; focus waits for the frame.
    expect(screen.getByText('notes.pdf')).not.toHaveFocus()
    act(() => frames.forEach((cb) => cb(0)))
    expect(screen.getByText('notes.pdf')).toHaveFocus()
  })

  describe('focusItem without scrolling', () => {
    // A list region that has painted nothing: the test paints an item by hand.
    function Unpainted() {
      const value = useExplorer()
      const { listRef } = value
      useLayoutEffect(() => {
        ex = value
      })
      return (
        <div ref={listRef} tabIndex={-1} data-testid="list">
          <input aria-label="Other" />
        </div>
      )
    }
    const paint = (key: string) => {
      const el = document.createElement('div')
      el.tabIndex = -1
      el.setAttribute('data-explorer-key', key)
      screen.getByTestId('list').appendChild(el)
      return el
    }
    const frames: FrameRequestCallback[] = []
    const setup = async () => {
      frames.length = 0
      await mountPage('/workspaces/ws-1', <Unpainted />)
      const scroller = vi.fn()
      act(() => ex.registerScroller(scroller))
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
      return scroller
    }

    it('asks the list to scroll by default, and with { scroll: true } or an empty options object', async () => {
      const scroller = await setup()
      act(() => ex.focusItem('doc:d2'))
      expect(scroller).toHaveBeenLastCalledWith(3)
      act(() => ex.focusItem('doc:d2', { scroll: true }))
      act(() => ex.focusItem('doc:d2', {}))
      expect(scroller).toHaveBeenCalledTimes(3)
    })

    it('with { scroll: false } never asks the list to scroll', async () => {
      const scroller = await setup()
      act(() => ex.focusItem('doc:d2', { scroll: false }))
      expect(scroller).not.toHaveBeenCalled()
    })

    it('with { scroll: false } still focuses an item that the list has painted by the next frame', async () => {
      await setup()
      act(() => ex.focusItem('doc:d2', { scroll: false }))
      const el = paint('doc:d2')
      act(() => frames.forEach((cb) => cb(0)))
      expect(el).toHaveFocus()
    })

    it('with { scroll: false } leaves focus where it is for an item that is not painted', async () => {
      await setup()
      screen.getByLabelText('Other').focus()
      act(() => ex.focusItem('doc:d2', { scroll: false }))
      act(() => frames.forEach((cb) => cb(0)))
      expect(screen.getByLabelText('Other')).toHaveFocus()
    })

    it('with { scroll: false } still leaves alone the focus that the user moved in the meantime', async () => {
      await setup()
      act(() => ex.focusItem('doc:d2', { scroll: false }))
      const el = paint('doc:d2')
      screen.getByLabelText('Other').focus()
      act(() => frames.forEach((cb) => cb(0)))
      expect(el).not.toHaveFocus()
      expect(screen.getByLabelText('Other')).toHaveFocus()
    })

    it('with { scroll: false } an item that is painted already is focused at once, as ever', async () => {
      await setup()
      const el = paint('doc:d2')
      act(() => ex.focusItem('doc:d2', { scroll: false }))
      expect(el).toHaveFocus()
      expect(frames).toHaveLength(0)
    })
  })

  it('an item that is not in the list is not scrolled to', async () => {
    await mountPage()
    const scroller = vi.fn()
    act(() => ex.registerScroller(scroller))
    act(() => ex.focusItem('doc:nope'))
    expect(scroller).not.toHaveBeenCalled()
  })

  it('the index it scrolls to counts the visible items: one that a move is hiding is not there', async () => {
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    // A list that has painted nothing yet.
    function Unpainted() {
      const value = useExplorer()
      const { listRef } = value
      useLayoutEffect(() => {
        ex = value
      })
      return <div ref={listRef} />
    }
    await mountPage('/workspaces/ws-1', <Unpainted />)
    const scroller = vi.fn()
    act(() => ex.registerScroller(scroller))
    let moved: Promise<void> = Promise.resolve()
    act(() => { moved = ex.actions.move([ex.data.items.find((i) => i.key === 'doc:d1')!], 'contracts') })
    await waitFor(() => expect(ex.visibleItems.map((i) => i.key)).not.toContain('doc:d1'))
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    // d2 is item 3 of the data (two folders, d1, d2) and item 2 of what is visible.
    act(() => ex.focusItem('doc:d2'))
    expect(scroller).toHaveBeenCalledWith(2)
    // And the hidden one itself is not scrolled to at all.
    scroller.mockClear()
    act(() => ex.focusItem('doc:d1'))
    expect(scroller).not.toHaveBeenCalled()
    await act(async () => { finish(); await moved })
  })

  describe('focusAfterRemoval', () => {
    it('focuses the item it is given', async () => {
      await mountPage()
      screen.getByLabelText('Search').focus()
      act(() => ex.focusAfterRemoval('doc:d1'))
      expect(screen.getByText('plan.pdf')).toHaveFocus()
    })

    it('with nothing left to focus, the list region', async () => {
      await mountPage()
      screen.getByLabelText('Search').focus()
      act(() => ex.focusAfterRemoval(null))
      expect(screen.getByTestId('list')).toHaveFocus()
    })

    it('a key that is not listed also falls back to the list region', async () => {
      await mountPage()
      act(() => ex.focusAfterRemoval('doc:gone'))
      expect(screen.getByTestId('list')).toHaveFocus()
    })

    it('a row that refuses focus falls back at once, not to the page', async () => {
      function Unfocusable() {
        const value = useExplorer()
        const { listRef, visibleItems } = value
        useLayoutEffect(() => {
          ex = value
        })
        return (
          <div ref={listRef} tabIndex={-1} data-testid="list">
            {visibleItems.map((item) => <div key={item.key} data-explorer-key={item.key}>{item.name}</div>)}
          </div>
        )
      }
      await mountPage('/workspaces/ws-1', <Unfocusable />)
      act(() => ex.focusAfterRemoval('doc:d1'))
      expect(screen.getByTestId('list')).toHaveFocus()
    })

    it('an item the list never paints falls back a frame later, to the list region', async () => {
      function Never() {
        const value = useExplorer()
        const { listRef, registerScroller } = value
        useLayoutEffect(() => {
          ex = value
          registerScroller(() => {})
          return () => registerScroller(null)
        }, [value, registerScroller])
        return <div ref={listRef} tabIndex={-1} data-testid="list" />
      }
      await mountPage('/workspaces/ws-1', <Never />)
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
      act(() => ex.focusAfterRemoval('doc:d1'))
      // Waiting for the paint: nothing has moved yet.
      expect(screen.getByTestId('list')).not.toHaveFocus()
      act(() => frames.forEach((cb) => cb(0)))
      expect(screen.getByTestId('list')).toHaveFocus()
    })

    it('an item painted a frame later that still refuses focus falls back too', async () => {
      function Late() {
        const value = useExplorer()
        const { listRef, visibleItems, registerScroller } = value
        const [painted, setPainted] = useState(false)
        useLayoutEffect(() => {
          ex = value
          registerScroller(() => setPainted(true))
          return () => registerScroller(null)
        }, [value, registerScroller])
        return (
          <div ref={listRef} tabIndex={-1} data-testid="list">
            {painted && visibleItems.map((item) => <div key={item.key} data-explorer-key={item.key}>{item.name}</div>)}
          </div>
        )
      }
      await mountPage('/workspaces/ws-1', <Late />)
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
      act(() => ex.focusAfterRemoval('doc:d1'))
      expect(screen.getByText('plan.pdf')).toBeInTheDocument()
      act(() => frames.forEach((cb) => cb(0)))
      expect(screen.getByTestId('list')).toHaveFocus()
    })

    it('and to the search field when the region cannot take focus either', async () => {
      function NeverInPlain() {
        const value = useExplorer()
        const { listRef } = value
        useLayoutEffect(() => {
          ex = value
        })
        return <div ref={listRef}><input id="explorer-search" aria-label="Search" /></div>
      }
      await mountPage('/workspaces/ws-1', <NeverInPlain />)
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
      act(() => ex.focusAfterRemoval('doc:d2'))
      act(() => frames.forEach((cb) => cb(0)))
      expect(screen.getByLabelText('Search')).toHaveFocus()
    })

    describe('the frame that waits for an unpainted item', () => {
      /** A list that paints its items only once it has been asked to scroll, beside an input of its own. */
      function Waiting() {
        const value = useExplorer()
        const { listRef, visibleItems, registerScroller } = value
        const [painted, setPainted] = useState(false)
        useLayoutEffect(() => {
          ex = value
          registerScroller(() => setPainted(true))
          return () => registerScroller(null)
        }, [value, registerScroller])
        return (
          <div>
            <div ref={listRef} tabIndex={-1} data-testid="list">
              {painted && visibleItems.map((item) => <div key={item.key} tabIndex={-1} data-explorer-key={item.key}>{item.name}</div>)}
            </div>
            <input aria-label="Other" />
          </div>
        )
      }
      /** The frames the test runs by hand; a cancelled one is gone. */
      function queueFrames() {
        const queued = new Map<number, FrameRequestCallback>()
        let next = 1
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
          queued.set(next, cb)
          return next++
        })
        const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
          queued.delete(id)
        })
        return { queued, cancel, run: () => [...queued.entries()].forEach(([id, cb]) => (queued.delete(id), cb(0))) }
      }

      it('never takes focus the user has moved in the meantime', async () => {
        await mountPage('/workspaces/ws-1', <Waiting />)
        const frames = queueFrames()
        act(() => ex.focusAfterRemoval('doc:d1'))
        // Painted by the scroll, and waiting for the frame; the user tabs to the input.
        screen.getByLabelText('Other').focus()
        act(() => frames.run())
        expect(screen.getByLabelText('Other')).toHaveFocus()
        expect(screen.getByText('plan.pdf')).not.toHaveFocus()
        expect(screen.getByTestId('list')).not.toHaveFocus()
      })

      it('nor does the fallback: a region does not pull focus back from where the user went', async () => {
        function Never() {
          const value = useExplorer()
          const { listRef, registerScroller } = value
          useLayoutEffect(() => {
            ex = value
            registerScroller(() => {})
            return () => registerScroller(null)
          }, [value, registerScroller])
          return (
            <div>
              <div ref={listRef} tabIndex={-1} data-testid="list" />
              <input aria-label="Other" />
            </div>
          )
        }
        await mountPage('/workspaces/ws-1', <Never />)
        const frames = queueFrames()
        act(() => ex.focusAfterRemoval('doc:d1'))
        screen.getByLabelText('Other').focus()
        act(() => frames.run())
        expect(screen.getByLabelText('Other')).toHaveFocus()
      })

      it('still focuses the item when focus has not moved from where it was when the frame was asked for', async () => {
        await mountPage('/workspaces/ws-1', <Waiting />)
        screen.getByLabelText('Other').focus()
        const frames = queueFrames()
        act(() => ex.focusAfterRemoval('doc:d1'))
        act(() => frames.run())
        expect(screen.getByText('plan.pdf')).toHaveFocus()
      })

      it('and when focus fell to the page (the removed row held it)', async () => {
        await mountPage('/workspaces/ws-1', <Waiting />)
        const frames = queueFrames()
        act(() => ex.focusAfterRemoval('doc:d1'))
        expect(document.body).toHaveFocus()
        act(() => frames.run())
        expect(screen.getByText('plan.pdf')).toHaveFocus()
      })

      it('is cancelled when the provider unmounts: nothing is focused afterwards', async () => {
        // The search field is out of the provider's tree: the fallback would reach it if a frame ran after the unmount.
        const outside = document.createElement('input')
        outside.id = 'explorer-search'
        document.body.append(outside)
        try {
          const view = await mountPage('/workspaces/ws-1', <Waiting />)
          const frames = queueFrames()
          act(() => ex.focusAfterRemoval('doc:d1'))
          expect(frames.queued.size).toBe(1)
          const [id] = [...frames.queued.keys()]
          view.unmount()
          expect(frames.cancel).toHaveBeenCalledWith(id)
          act(() => frames.run())
          expect(outside).not.toHaveFocus()
          expect(document.body).toHaveFocus()
        } finally {
          outside.remove()
        }
      })

      it('a frame that has run is not cancelled again', async () => {
        const view = await mountPage('/workspaces/ws-1', <Waiting />)
        const frames = queueFrames()
        act(() => ex.focusAfterRemoval('doc:d1'))
        act(() => frames.run())
        view.unmount()
        expect(frames.cancel).not.toHaveBeenCalled()
      })

      it('every frame still waiting is cancelled', async () => {
        // A list that never paints what it is asked to scroll to, so each request leaves a frame waiting.
        function Never() {
          const value = useExplorer()
          const { listRef, registerScroller } = value
          useLayoutEffect(() => {
            ex = value
            registerScroller(() => {})
            return () => registerScroller(null)
          }, [value, registerScroller])
          return <div ref={listRef} tabIndex={-1} />
        }
        const view = await mountPage('/workspaces/ws-1', <Never />)
        const frames = queueFrames()
        act(() => ex.focusItem('doc:d1'))
        act(() => ex.focusItem('doc:d2'))
        expect(frames.queued.size).toBe(2)
        view.unmount()
        expect(frames.cancel).toHaveBeenCalledTimes(2)
        expect(frames.queued.size).toBe(0)
      })
    })

    it('focusItem alone does not fall back: an item that never paints leaves focus where it was', async () => {
      function Never() {
        const value = useExplorer()
        const { listRef } = value
        useLayoutEffect(() => {
          ex = value
        })
        return <div ref={listRef} tabIndex={-1} data-testid="list"><input aria-label="Other" /></div>
      }
      await mountPage('/workspaces/ws-1', <Never />)
      screen.getByLabelText('Other').focus()
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length })
      act(() => ex.focusItem('doc:d1'))
      act(() => frames.forEach((cb) => cb(0)))
      expect(screen.getByLabelText('Other')).toHaveFocus()
    })

    it('with neither a list region nor a search field there is nowhere to go, and nothing breaks', async () => {
      function Bare() {
        const value = useExplorer()
        useLayoutEffect(() => {
          ex = value
        })
        return <button type="button">elsewhere</button>
      }
      await mountPage('/workspaces/ws-1', <Bare />)
      const other = screen.getByRole('button', { name: 'elsewhere' })
      other.focus()
      expect(() => act(() => ex.focusAfterRemoval(null))).not.toThrow()
      expect(() => act(() => ex.focusAfterRemoval('doc:d1'))).not.toThrow()
      expect(other).toHaveFocus()
    })

    it('a list region that cannot take focus falls back to the search field', async () => {
      function Plain() {
        const value = useExplorer()
        const { listRef } = value
        useLayoutEffect(() => {
          ex = value
        })
        return (
          <div ref={listRef}>
            <input id="explorer-search" aria-label="Search" />
          </div>
        )
      }
      await mountPage('/workspaces/ws-1', <Plain />)
      act(() => ex.focusAfterRemoval(null))
      expect(screen.getByLabelText('Search')).toHaveFocus()
    })
  })
})

describe('the file picker', () => {
  it('openPicker clicks the hidden input, and two picked files go to the uploader', async () => {
    await mountPage()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    act(() => ex.openPicker())
    expect(click).toHaveBeenCalledTimes(1)
    const input = screen.getByTestId('explorer-file-input') as HTMLInputElement
    expect(click.mock.contexts[0]).toBe(input)
    expect(input).toHaveAttribute('type', 'file')
    expect(input).toHaveAttribute('multiple')

    const a = new File(['a'], 'a.pdf', { type: 'application/pdf' })
    const b = new File(['b'], 'b.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [a, b] } })
    expect(uploader.uploadFiles).toHaveBeenCalledTimes(1)
    expect(uploader.uploadFiles).toHaveBeenCalledWith([a, b])
  })

  it('the input is cleared after a pick, so the same file can be picked again', async () => {
    await mountPage()
    const input = screen.getByTestId('explorer-file-input') as HTMLInputElement
    let value = 'C:\\fakepath\\a.pdf'
    Object.defineProperty(input, 'value', { configurable: true, get: () => value, set: (v: string) => { value = v } })
    fireEvent.change(input, { target: { files: [new File(['a'], 'a.pdf')] } })
    expect(uploader.uploadFiles).toHaveBeenCalledTimes(1)
    expect(value).toBe('')
  })

  it('an empty pick uploads nothing', async () => {
    await mountPage()
    fireEvent.change(screen.getByTestId('explorer-file-input'), { target: { files: [] } })
    expect(uploader.uploadFiles).not.toHaveBeenCalled()
  })

  it('the context\'s uploadFiles is the same uploader (a desktop drop uses it)', async () => {
    await mountPage()
    const f = new File(['a'], 'a.pdf')
    act(() => void ex.uploadFiles([f]))
    expect(uploader.uploadFiles).toHaveBeenCalledWith([f])
  })

  it('the input is out of the way: hidden, not a tab stop', async () => {
    await mountPage()
    const input = screen.getByTestId('explorer-file-input')
    expect(input).toHaveAttribute('hidden')
    expect(input).toHaveAttribute('tabindex', '-1')
  })

  it('Upload from the commands opens the picker', async () => {
    await mountPage()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    act(() => ex.actions.run('upload'))
    expect(click).toHaveBeenCalledTimes(1)
  })
})

describe('where nothing can be created: a workspace or folder that failed', () => {
  const dialogOpen = () => screen.queryByRole('dialog')

  it('a healthy folder opens the New folder dialog', async () => {
    await mountPage()
    act(() => ex.actions.run('newFolder'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  async function mountFailed(kind: 'folder-404' | 'folder-403' | 'workspace-403') {
    if (kind === 'workspace-403') workspacesApi.getWorkspace.mockRejectedValue({ response: { status: 403 } })
    else workspacesApi.getFolder.mockRejectedValue({ response: { status: kind === 'folder-404' ? 404 : 403 } })
    const r = await renderExplorerPage(<Probe />, { url: kind === 'workspace-403' ? '/workspaces/ws-1' : '/workspaces/ws-1?folder=gone' })
    await waitFor(() => expect(ex?.data.workspaceFailure !== null || ex?.data.folderFailure !== null).toBe(true))
    return r
  }

  it.each(['folder-404', 'folder-403', 'workspace-403'] as const)('%s: not writable, whatever cwdId says', async (kind) => {
    await mountFailed(kind)
    expect(ex.writable).toBe(false)
    if (kind !== 'workspace-403') expect(ex.data.cwdId).toBe('gone')
  })

  it.each(['folder-404', 'folder-403', 'workspace-403'] as const)('%s: no picker, no upload, no new folder, no new note', async (kind) => {
    await mountFailed(kind)
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')

    act(() => ex.openPicker())
    act(() => ex.actions.run('upload'))
    expect(click).not.toHaveBeenCalled()

    act(() => void ex.uploadFiles([new File(['a'], 'a.pdf')]))
    fireEvent.change(screen.getByTestId('explorer-file-input'), { target: { files: [new File(['a'], 'a.pdf')] } })
    expect(uploader.uploadFiles).not.toHaveBeenCalled()

    act(() => ex.actions.run('newFolder'))
    expect(dialogOpen()).not.toBeInTheDocument()

    await act(async () => { await ex.actions.newNote() })
    act(() => ex.actions.run('newNote'))
    expect(documentsApi.createNote).not.toHaveBeenCalled()
  })

  it('a folder that failed is not where the uploader is pointed at, nor is New folder made inside it', async () => {
    await mountFailed('folder-404')
    // The uploader is built for the folder, but the provider never calls it.
    expect(uploader.useUpload).toHaveBeenLastCalledWith('ws-1', 'gone')
    expect(workspacesApi.createFolder).not.toHaveBeenCalled()
  })
})

describe('the dialogs the commands open', () => {
  it('render under the provider, beside the page', async () => {
    await mountPage()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => ex.actions.run('rename', [toFileItem(D1)]))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})

describe('the new-note hint (PF-50)', () => {
  it('is rendered once and always, apart from the page, with nothing to say while the root folder is known', async () => {
    await mountPage()
    const hints = document.querySelectorAll('#new-note-hint')
    expect(hints).toHaveLength(1)
    expect(hints[0]).toHaveClass('sr-only')
    expect(hints[0].textContent).toBe('')
  })

  it('says that the folders are still loading while there is no root folder, and is still one', async () => {
    workspacesApi.getFolders.mockResolvedValue([])
    await renderExplorerPage(<Probe />)
    await waitFor(() => expect(ex?.data.isFoldersLoading).toBe(false))
    expect(ex.data.cwdId).toBeNull()
    expect(document.querySelectorAll('#new-note-hint')).toHaveLength(1)
    expect(document.getElementById('new-note-hint')).toHaveTextContent('Still loading this workspace’s folders.')
  })

  it('says nothing when the workspace could not be opened: that is not "still loading"', async () => {
    workspacesApi.getWorkspace.mockRejectedValue({ response: { status: 403 } })
    workspacesApi.getFolders.mockResolvedValue([])
    await renderExplorerPage(<Probe />)
    await waitFor(() => expect(ex?.data.workspaceFailure).not.toBeNull())
    await waitFor(() => expect(ex.data.isFoldersLoading).toBe(false))
    expect(ex.data.cwdId).toBeNull()
    expect(ex.writable).toBe(false)
    expect(document.querySelectorAll('#new-note-hint')).toHaveLength(1)
    expect(document.getElementById('new-note-hint')).toBeEmptyDOMElement()
  })
})
