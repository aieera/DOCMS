import { act, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useExplorer, type ExplorerContextValue } from '@/components/explorer/ExplorerProvider'
import { makeDoc, makeFolder, renderExplorerPage } from '@/components/explorer/__tests__/harness'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import type { Document } from '@/types/api'

import { ExplorerPane } from '../ExplorerPane'

// The pane on the REAL provider and data hook: a new sort or search of the open folder keeps the
// previous rows (placeholder data) until the new ones arrive, so the selection survives it and the
// file pane is never taken away. The API modules are mocked; everything between them and the pane is real.

const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn(), getVersions: vi.fn(), updateDocument: vi.fn(), restoreVersion: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({ getWorkspace: vi.fn(), getFolders: vi.fn(), getFolder: vi.fn() }))
const activity = vi.hoisted(() => vi.fn())
vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: activity }))
vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }), reviewTagSuggestions: vi.fn() }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: () => ({ uploadVersion: vi.fn(), uploadFiles: vi.fn() }) }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn(), message: vi.fn() } }))

const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' })
const doc = (id: string): Document => makeDoc({ id, title: `${id}.pdf`, description: `About ${id}` })
const A = doc('a')
const B = doc('b')
const C = doc('c')

let ex: ExplorerContextValue
/** The answer for each request, by `sort_order` and `query`; one can be held open by a test. */
let answers: Record<string, Document[]>
let hold: { key: string; gate: Promise<void> } | null

const keyOf = (p: Record<string, string>) => `${p.sort_order}|${p.query ?? ''}`
const ASC = 'SORT_ORDER_ASC|'
const DESC = 'SORT_ORDER_DESC|'

function Page() {
  const value = useExplorer()
  useLayoutEffect(() => {
    ex = value
  })
  return (
    <>
      {value.visibleItems.map((item) => (
        <button key={item.key} type="button" onClick={() => value.selection.selectOnly(item.key)}>
          pick {item.name}
        </button>
      ))}
      <button type="button" onClick={() => value.view.setSort('name')}>
        sort
      </button>
      <button type="button" onClick={() => value.view.setQuery('b')}>
        search b
      </button>
      <ExplorerPane />
    </>
  )
}

async function mountPage() {
  const view = await renderExplorerPage(<Page />, { url: '/workspaces/ws-1' })
  await waitFor(() => expect(ex?.data.isLoading).toBe(false))
  await waitFor(() => expect(screen.getByRole('button', { name: 'pick a.pdf' })).toBeInTheDocument())
  return view
}

beforeEach(() => {
  ex = undefined as never
  hold = null
  answers = { [ASC]: [A, B, C], [DESC]: [C, B, A], [`${ASC}b`]: [B] }
  documentsApi.getDocuments.mockReset().mockImplementation(async (_ws: string, params: Record<string, string>) => {
    if (hold && hold.key === keyOf(params)) await hold.gate
    return { documents: answers[keyOf(params)] ?? [], pagination: { next_page_token: '' } }
  })
  documentsApi.getVersions.mockReset().mockResolvedValue([])
  documentsApi.updateDocument.mockReset().mockResolvedValue({})
  workspacesApi.getWorkspace.mockReset().mockResolvedValue({ id: 'ws-1', name: 'Acme', document_count: 3, member_count: 1, created_at: '2026-01-01T00:00:00Z' })
  workspacesApi.getFolders.mockReset().mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT]))
  workspacesApi.getFolder.mockReset().mockResolvedValue(ROOT)
  activity.mockReset().mockReturnValue({ data: { nodes: [] }, isLoading: false, isError: false })
  useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
  // Name descending is not the stored preference's default, so the sort button really changes the request.
  useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
})

afterEach(() => {
  useAuthStore.setState({ user: null })
})

describe('ExplorerPane on the real provider: a new sort', () => {
  it('keeps the selection and the very same file pane while the new order loads, and after', async () => {
    let release!: () => void
    hold = { key: DESC, gate: new Promise<void>((r) => (release = r)) }
    const { user } = await mountPage()
    await user.click(screen.getByRole('button', { name: 'pick b.pdf' }))
    const heading = await screen.findByRole('heading', { level: 2, name: 'b.pdf' })
    const field = screen.getByRole('textbox', { name: 'Description' })
    expect(ex.selection.selected).toEqual(new Set(['doc:b']))

    // The sort changes (the toggle flips Name to descending) and the request is held open.
    await user.click(screen.getByRole('button', { name: 'sort' }))
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalledWith('ws-1', expect.objectContaining({ sort_order: 'SORT_ORDER_DESC' }), { suppressErrorToast: true }))
    expect(ex.data.isReloading).toBe(true)
    expect(ex.selection.selected).toEqual(new Set(['doc:b']))
    expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBe(heading)
    expect(screen.getByRole('textbox', { name: 'Description' })).toBe(field)

    await act(async () => release())
    await waitFor(() => expect(ex.data.isReloading).toBe(false))
    expect(ex.visibleItems.map((i) => i.key)).toEqual(['doc:c', 'doc:b', 'doc:a'])
    expect(ex.selection.selected).toEqual(new Set(['doc:b']))
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBe(heading)
    expect(screen.getByRole('textbox', { name: 'Description' })).toBe(field)
  })

  it('keeps a multi-selection\'s pane too', async () => {
    let release!: () => void
    hold = { key: DESC, gate: new Promise<void>((r) => (release = r)) }
    const { user } = await mountPage()
    act(() => ex.selection.selectAll())
    expect(await screen.findByRole('heading', { level: 2, name: '3 items selected' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'sort' }))
    await waitFor(() => expect(ex.data.isReloading).toBe(true))
    expect(screen.getByRole('heading', { level: 2, name: '3 items selected' })).toBeInTheDocument()
    await act(async () => release())
    await waitFor(() => expect(ex.data.isReloading).toBe(false))
    expect(screen.getByRole('heading', { level: 2, name: '3 items selected' })).toBeInTheDocument()
  })
})

describe('ExplorerPane on the real provider: a new search', () => {
  it('keeps the file pane while the search is asked, and falls back to the folder once the file is not in the result', async () => {
    let release!: () => void
    hold = { key: `${ASC}b`, gate: new Promise<void>((r) => (release = r)) }
    const { user } = await mountPage()
    await user.click(screen.getByRole('button', { name: 'pick c.pdf' }))
    await screen.findByRole('heading', { level: 2, name: 'c.pdf' })

    await user.click(screen.getByRole('button', { name: 'search b' }))
    await waitFor(() => expect(ex.data.isReloading).toBe(true))
    expect(screen.getByRole('heading', { level: 2, name: 'c.pdf' })).toBeInTheDocument()
    expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()

    // The result has no c.pdf: the selection reconciles it away and the pane describes the folder.
    await act(async () => release())
    await waitFor(() => expect(ex.data.isReloading).toBe(false))
    expect(ex.selection.selected.size).toBe(0)
    expect(await screen.findByRole('heading', { level: 2, name: 'Acme' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'c.pdf' })).not.toBeInTheDocument()
  })

  it('keeps the selected file when it is in the result', async () => {
    let release!: () => void
    hold = { key: `${ASC}b`, gate: new Promise<void>((r) => (release = r)) }
    const { user } = await mountPage()
    await user.click(screen.getByRole('button', { name: 'pick b.pdf' }))
    const heading = await screen.findByRole('heading', { level: 2, name: 'b.pdf' })

    await user.click(screen.getByRole('button', { name: 'search b' }))
    await waitFor(() => expect(ex.data.isReloading).toBe(true))
    await act(async () => release())
    await waitFor(() => expect(ex.data.isReloading).toBe(false))
    expect(ex.visibleItems.map((i) => i.key)).toEqual(['doc:b'])
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBe(heading)
  })
})

describe('ExplorerPane on the real provider: a read that fails for good', () => {
  const serverError = { response: { status: 500 } }

  it('settles to the empty Details landmark when the workspace read keeps failing with a server error (no permanent skeleton)', async () => {
    workspacesApi.getWorkspace.mockReset().mockRejectedValue(serverError)
    await renderExplorerPage(<ExplorerPane />, { url: '/workspaces/ws-1' })
    // Skeleton first, while the two retries run.
    expect(screen.getByTestId('explorer-pane-loading')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument())
    expect(workspacesApi.getWorkspace).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('settles to the empty Details landmark when the open folder keeps failing with a server error', async () => {
    workspacesApi.getFolder.mockReset().mockRejectedValue(serverError)
    await renderExplorerPage(<ExplorerPane />, { url: '/workspaces/ws-1?folder=f-open' })
    expect(screen.getByTestId('explorer-pane-loading')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument())
    expect(workspacesApi.getFolder).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('settles to the empty Details landmark for a workspace that is forbidden', async () => {
    workspacesApi.getWorkspace.mockReset().mockRejectedValue({ response: { status: 403 } })
    await renderExplorerPage(<ExplorerPane />, { url: '/workspaces/ws-1' })
    await waitFor(() => expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument())
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })
})
