// The explorer's commands: what `run` does for each (the matrix answers first), and the work behind
// them: batched moves with an optimistic hide, partial failure and Undo; batched deletes; downloads;
// the metadata export; new notes. The API modules and `notify` are mocked; the dialogs the hook
// renders are the real ones, except the three heavy ones that have tests of their own.

import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import { useLayoutEffect } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { isolate } from '@/lib/bidi'
import type { Document, Folder } from '@/types/api'
import foldersEn from '../../../../public/locales/en/folders.json'

import type { ExplorerData } from '../useExplorerData'
import type { ExplorerSelection } from '../useExplorerSelection'
import { focusTargetAfterRemoval, useExplorerActions, type ExplorerActions, type ExplorerActionsDeps } from '../useExplorerActions'

const documentsApi = vi.hoisted(() => ({
  moveDocument: vi.fn(),
  deleteDocument: vi.fn(),
  createNote: vi.fn(),
  getVersions: vi.fn(),
  getDownloadURL: vi.fn(),
}))
const workspacesApi = vi.hoisted(() => ({
  updateFolder: vi.fn(),
  deleteFolder: vi.fn(),
  createFolder: vi.fn(),
  getFolders: vi.fn(),
}))
const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), success: vi.fn(), message: vi.fn() }))
const navigate = vi.hoisted(() => vi.fn())
const downloadNdjson = vi.hoisted(() => vi.fn())

vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/lib/notify', () => ({ notify }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({ ...(await importOriginal<typeof import('@tanstack/react-router')>()), useNavigate: () => navigate }))
vi.mock('@/lib/download', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/download')>()), downloadNdjson }))
// Dialogs with tests of their own: here they only have to open on the right item.
vi.mock('@/components/documents/ShareDialog', () => ({
  ShareDialog: ({ open, documentId, documentTitle }: { open: boolean; documentId: string; documentTitle: string }) =>
    open ? <div role="dialog" aria-label="Share document" data-id={documentId}>{documentTitle}</div> : null,
}))
vi.mock('@/components/folders/ManageFolderAccessDialog', () => ({
  ManageFolderAccessDialog: ({ open, folder }: { open: boolean; folder: { id: string } }) =>
    open ? <div role="dialog" aria-label="Manage folder access" data-id={folder.id} /> : null,
}))
vi.mock('@/components/documents/BulkTagDialog', () => ({
  BulkTagDialog: ({ open, documents }: { open: boolean; documents: { id: string }[] }) =>
    open ? <div role="dialog" aria-label="Add tags" data-ids={documents.map((d) => d.id).join(',')} /> : null,
}))

const SILENT = { suppressErrorToast: true }
const created = '2026-01-01T00:00:00Z'

const fileItem = (id: string, over: Partial<Document> = {}) =>
  toFileItem({ id, title: `${id}.pdf`, workspace_id: 'ws-1', folder_id: 'f-cur', lifecycle_state: 'active', created_at: created, ...over } as Document)
const folderItem = (id: string, over: Partial<Folder> = {}) =>
  toFolderItem({ id, name: id, workspace_id: 'ws-1', path: `/${id}`, document_count: 0, created_at: created, ...over } as Folder)

const D1 = fileItem('d1')
const D2 = fileItem('d2')
const D3 = fileItem('d3')
const F1 = folderItem('f1', { parent_folder_id: 'f-cur' })
const HELD = fileItem('dh', { lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' })

const ROOT_FOLDER = { id: 'root', name: 'Workspace root', workspace_id: 'ws-1', path: '/', document_count: 0, child_folder_count: 1 } as Folder
const OPEN_FOLDER = { id: 'f-cur', name: 'Contracts', workspace_id: 'ws-1', path: '/Contracts', document_count: 0 } as Folder
const ARCHIVE = { id: 'f-9', name: 'Archive', workspace_id: 'ws-1', path: '/Archive', document_count: 0 } as Folder

function makeData(over: Partial<ExplorerData> = {}): ExplorerData {
  return { cwdId: 'f-cur', rootFolder: ROOT_FOLDER, folder: OPEN_FOLDER, items: [], ...over } as ExplorerData
}

/** A selection of `selectedItems`; `sel.selected` can be reassigned to change what is selected mid-test. */
function makeSelection(selectedItems: ExplorerItem[] = []) {
  const clear = vi.fn()
  const sel = { selectedItems, selected: new Set(selectedItems.map((i) => i.key)) as ReadonlySet<string>, clear }
  return { selection: sel as unknown as ExplorerSelection, clear, sel }
}

let latest: ExplorerActions

function Probe({ deps }: { deps: ExplorerActionsDeps }) {
  const actions = useExplorerActions(deps)
  // What the tests call into: the actions of the latest commit.
  useLayoutEffect(() => {
    latest = actions
  })
  return (
    <>
      <button type="button" data-testid="opener">row</button>
      {actions.dialogs}
    </>
  )
}

function mount({
  data: dataOver,
  selected = [],
  ...over
}: Partial<Omit<ExplorerActionsDeps, 'data'>> & { data?: Partial<ExplorerData>; selected?: ExplorerItem[] } = {}) {
  const { selection, clear, sel } = makeSelection(selected)
  const openPicker = vi.fn()
  const quickLook = vi.fn()
  const focusAfterRemoval = vi.fn()
  const base: ExplorerActionsDeps = {
    workspaceId: 'ws-1',
    search: { folder: 'f-cur' },
    data: makeData(dataOver),
    selection,
    manage: true,
    openPicker,
    quickLook,
    focusAfterRemoval,
    ...over,
  }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const ui = (deps: ExplorerActionsDeps) => (
    <QueryClientProvider client={qc}>
      <Probe deps={deps} />
    </QueryClientProvider>
  )
  const view = render(ui(base))
  /** Re-renders with changes to the deps (a different open folder, new items). */
  const update = (change: Partial<Omit<ExplorerActionsDeps, 'data'>> & { data?: Partial<ExplorerData> }) => {
    const next = { ...base, ...change, data: change.data ? makeData({ ...base.data, ...change.data }) : base.data }
    Object.assign(base, next)
    view.rerender(ui({ ...base }))
  }
  const invalidatedKeys = () => invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey)
  return { qc, clear, sel, openPicker, quickLook, focusAfterRemoval, update, invalidatedKeys, deps: base }
}

/** Runs a call that settles after some awaits, inside act. */
const settle = <T,>(fn: () => Promise<T>) => act(async () => { await fn() })

const rejection = (message: string) => Object.assign(new Error('Request failed'), { response: { data: { error: message } } })

beforeAll(() => {
  // The new-folder dialog reads its copy from the `folders` namespace, which the test setup does not load.
  i18n.addResourceBundle('en', 'folders', foldersEn, true, true)
})

beforeEach(() => {
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi), ...Object.values(notify), ...Object.values(toast), navigate, downloadNdjson]) fn.mockReset()
  documentsApi.moveDocument.mockResolvedValue({})
  documentsApi.deleteDocument.mockResolvedValue(undefined)
  workspacesApi.updateFolder.mockResolvedValue({})
  workspacesApi.deleteFolder.mockResolvedValue(undefined)
  workspacesApi.getFolders.mockResolvedValue([])
  toast.loading.mockReturnValue('progress-1')
})

describe('run: the matrix answers first', () => {
  it('a rule block is said as an info toast and nothing else happens', () => {
    mount()
    act(() => latest.run('download', [F1, D2]))
    expect(notify.info).toHaveBeenCalledWith('Select files to download')
    expect(documentsApi.getVersions).not.toHaveBeenCalled()
    expect(toast.loading).not.toHaveBeenCalled()
  })

  it('names the held items for delete and move, and opens nothing', () => {
    mount()
    act(() => latest.run('delete', [HELD]))
    expect(notify.info).toHaveBeenLastCalledWith('1 selected item is under legal hold')
    act(() => latest.run('move', [HELD, D1, fileItem('dh2', { lifecycle_state: 'legal_hold' })]))
    expect(notify.info).toHaveBeenLastCalledWith('2 selected items are under legal hold')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('tags are a write: a held file in the selection names the hold and opens no dialog; export, which only reads, runs', () => {
    mount()
    act(() => latest.run('tag', [HELD, D1]))
    expect(notify.info).toHaveBeenLastCalledWith('1 selected item is under legal hold')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    notify.info.mockClear()
    act(() => latest.run('export', [HELD, D1]))
    expect(notify.info).not.toHaveBeenCalled()
    expect(downloadNdjson).toHaveBeenCalledTimes(1)
  })

  it('a folder without the manage role: rename, share and delete say who can', () => {
    mount({ manage: false })
    for (const cmd of ['rename', 'share', 'delete'] as const) {
      notify.info.mockClear()
      act(() => latest.run(cmd, [F1]))
      expect(notify.info).toHaveBeenCalledWith('Only workspace admins can do this with folders')
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('a command that is off does nothing, not even a message', () => {
    mount()
    act(() => latest.run('share', [D1, D2]))
    act(() => latest.run('rename', []))
    act(() => latest.run('quickLook', [D1, D2]))
    expect(notify.info).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('takes the selection when no items are given', () => {
    const { selection } = makeSelection([D1])
    const m = mount({ selection })
    act(() => latest.run('quickLook'))
    expect(m.quickLook).toHaveBeenCalledWith('d1')
  })

  it('no root folder: upload and new note do nothing (cwdId null)', () => {
    const m = mount({ data: { cwdId: null, rootFolder: undefined } })
    act(() => latest.run('upload', []))
    act(() => latest.run('newNote', []))
    expect(m.openPicker).not.toHaveBeenCalled()
    expect(documentsApi.createNote).not.toHaveBeenCalled()
  })

  it('upload opens the picker, quick look opens the overlay', () => {
    const m = mount()
    act(() => latest.run('upload', []))
    expect(m.openPicker).toHaveBeenCalledTimes(1)
    act(() => latest.run('quickLook', [D2]))
    expect(m.quickLook).toHaveBeenCalledWith('d2')
  })

  it('keeps its identity across renders with new data, so a held handler stays current', () => {
    const m = mount()
    const before = [latest.run, latest.move, latest.remove, latest.download, latest.newNote, latest.exportMetadata]
    m.update({ data: { items: [D1, D2], cwdId: 'f-other' } })
    expect([latest.run, latest.move, latest.remove, latest.download, latest.newNote, latest.exportMetadata]).toEqual(before)
    // ...and the stable run reads the new data: no root any more means no upload.
    m.update({ data: { cwdId: null } })
    act(() => latest.run('upload', []))
    expect(m.openPicker).not.toHaveBeenCalled()
  })
})

describe('run: the dialogs', () => {
  it('rename opens the document dialog for a file and the folder dialog for a folder', async () => {
    mount()
    act(() => latest.run('rename', [D1]))
    expect(await screen.findByTestId('rename-document-input')).toHaveValue('d1.pdf')
    act(() => latest.run('rename', [F1]))
    expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue('f1')
    expect(screen.queryByTestId('rename-document-input')).not.toBeInTheDocument()
  })

  it('share opens the document dialog on a file and the folder access dialog on a folder', () => {
    mount()
    act(() => latest.run('share', [D1]))
    expect(screen.getByRole('dialog', { name: 'Share document' })).toHaveAttribute('data-id', 'd1')
    act(() => latest.run('share', [F1]))
    expect(screen.getByRole('dialog', { name: 'Manage folder access' })).toHaveAttribute('data-id', 'f1')
    expect(screen.queryByRole('dialog', { name: 'Share document' })).not.toBeInTheDocument()
  })

  it('tag takes the files of a mixed selection and leaves the folders out', () => {
    mount()
    act(() => latest.run('tag', [F1, D1, D2]))
    expect(screen.getByRole('dialog', { name: 'Add tags' })).toHaveAttribute('data-ids', 'd1,d2')
  })

  it('new folder: the parent name is isolated, the folder is created under the open folder, and the dialog closes', async () => {
    const user = userEvent.setup()
    workspacesApi.createFolder.mockResolvedValue({ id: 'new' })
    mount()
    act(() => latest.run('newFolder', []))
    expect(await screen.findByText(`Creates a folder inside ${isolate('Contracts')}.`)).toBeInTheDocument()
    await user.type(screen.getByTestId('new-folder-name'), 'Reports')
    await user.click(screen.getByTestId('new-folder-private'))
    await user.click(screen.getByTestId('new-folder-create'))
    await waitFor(() => expect(workspacesApi.createFolder).toHaveBeenCalledWith('ws-1', 'Reports', 'f-cur', 'private', SILENT))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Folder created'))
    await waitFor(() => expect(screen.queryByTestId('new-folder-name')).not.toBeInTheDocument())
  })

  // Inside the root folder, where a move and a bulk upload put theirs: the level's names stay unique.
  it('new folder at the workspace root is made in the root folder', async () => {
    const user = userEvent.setup()
    workspacesApi.createFolder.mockResolvedValue({ id: 'new' })
    mount({ search: {}, data: { cwdId: 'root', folder: undefined } })
    act(() => latest.run('newFolder', []))
    await user.type(await screen.findByTestId('new-folder-name'), 'Reports')
    await user.click(screen.getByTestId('new-folder-create'))
    await waitFor(() => expect(workspacesApi.createFolder).toHaveBeenCalledWith('ws-1', 'Reports', 'root', 'shared', SILENT))
  })

  it('new folder in a workspace with no root folder is parentless, and that folder becomes its root', async () => {
    const user = userEvent.setup()
    workspacesApi.createFolder.mockResolvedValue({ id: 'new' })
    mount({ search: {}, data: { cwdId: null, rootFolder: undefined, folder: undefined } })
    act(() => latest.run('newFolder', []))
    await user.type(await screen.findByTestId('new-folder-name'), 'Reports')
    await user.click(screen.getByTestId('new-folder-create'))
    await waitFor(() => expect(workspacesApi.createFolder).toHaveBeenCalledWith('ws-1', 'Reports', undefined, 'shared', SILENT))
  })

  it('a folder that cannot be created leaves the dialog open on what was typed', async () => {
    const user = userEvent.setup()
    workspacesApi.createFolder.mockRejectedValue(rejection('A folder with this name already exists'))
    mount()
    act(() => latest.run('newFolder', []))
    await user.type(await screen.findByTestId('new-folder-name'), 'Reports')
    await user.click(screen.getByTestId('new-folder-create'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A folder with this name already exists'))
    expect(screen.getByTestId('new-folder-name')).toHaveValue('Reports')
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('move opens the picker on the items, with the open folder refused, and runs the move itself', async () => {
    const user = userEvent.setup()
    workspacesApi.getFolders.mockResolvedValue([
      ROOT_FOLDER,
      ARCHIVE,
      OPEN_FOLDER,
    ])
    const m = mount({ selected: [D1, F1] })
    act(() => latest.run('move', [D1, F1]))
    expect(await screen.findByRole('dialog', { name: 'Move 2 items' })).toBeInTheDocument()
    // The open folder is where they are.
    await screen.findByTestId('move-picker-folder-f-9')
    expect(screen.getByRole('button', { name: 'Contracts' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'Archive' }))
    await user.click(screen.getByTestId('move-document-submit'))
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-9', SILENT))
    expect(workspacesApi.updateFolder).toHaveBeenCalledWith('f1', { new_parent_folder_id: 'f-9' }, SILENT)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 2 items', expect.anything()))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Move 2 items' })).not.toBeInTheDocument())
    // The batch was the selection, so a full success clears it.
    await waitFor(() => expect(m.clear).toHaveBeenCalledTimes(1))
  })

  it('documents may be moved to the root folder from the picker', async () => {
    const user = userEvent.setup()
    workspacesApi.getFolders.mockResolvedValue([ROOT_FOLDER, OPEN_FOLDER])
    mount()
    act(() => latest.run('move', [D1]))
    await user.click(await screen.findByTestId('move-picker-folder-root'))
    await user.click(screen.getByTestId('move-document-submit'))
    await waitFor(() => expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'root', SILENT))
  })

  it('delete asks first, with the count, the Trash promise and, for folders, the empty-folder rule', async () => {
    mount()
    act(() => latest.run('delete', [D1, F1]))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 items?' })
    expect(within(dialog).getByText('The selected documents move to Trash, where an admin can restore them.')).toBeInTheDocument()
    expect(within(dialog).getByText('Folders must be empty to be deleted.')).toBeInTheDocument()
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()
  })

  it('no folders, no folder rule; one item reads "Delete 1 item?"', async () => {
    mount()
    act(() => latest.run('delete', [D1]))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 item?' })
    expect(within(dialog).queryByText('Folders must be empty to be deleted.')).not.toBeInTheDocument()
  })

  it('cancelling a delete deletes nothing', async () => {
    const user = userEvent.setup()
    mount()
    act(() => latest.run('delete', [D1]))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(documentsApi.deleteDocument).not.toHaveBeenCalled()
  })
})

describe('the move picker', () => {
  /** Opens the picker on `items`, picks Archive and presses Move; the move itself is whatever the mocks do. */
  async function pickArchive(user: ReturnType<typeof userEvent.setup>, items: ExplorerItem[]) {
    act(() => latest.run('move', items))
    await screen.findByTestId('move-picker-folder-f-9')
    await user.click(screen.getByRole('button', { name: 'Archive' }))
    await user.click(screen.getByTestId('move-document-submit'))
  }
  const pickerGone = (title: string) => waitFor(() => expect(screen.queryByRole('dialog', { name: title })).not.toBeInTheDocument())

  beforeEach(() => {
    workspacesApi.getFolders.mockResolvedValue([ROOT_FOLDER, ARCHIVE, OPEN_FOLDER])
  })

  it('closes at once: the batch, the hidden rows and Undo carry on without it', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    mount()
    await pickArchive(user, [D1])

    // The call is still in flight, and the picker is already gone.
    await pickerGone('Move 1 item')
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-9', SILENT)
    expect(notify.success).not.toHaveBeenCalled()
    // What the user sees instead: the progress toast, and the row hidden.
    expect(toast.loading).toHaveBeenCalledWith('Moving 1 item…')
    expect(latest.movingKeys).toEqual(new Set(['doc:d1']))

    await act(async () => { finish() })
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 1 item', { undo: { onUndo: expect.any(Function) } }))
    await waitFor(() => expect(latest.movingKeys.size).toBe(0))
    // Undo is reachable on the toast, not trapped behind the dialog.
    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    documentsApi.moveDocument.mockReset().mockResolvedValue({})
    await settle(() => opts.undo.onUndo())
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-cur', SILENT)
  })

  it('re-homes focus to the row next to the moved ones: the picker\'s opener is hidden by then', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    const m = mount({ data: { items } })
    const opener = screen.getByTestId('opener')
    opener.focus()
    await pickArchive(user, [items[1]])
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenCalledWith('doc:c'))
    expect(m.focusAfterRemoval).toHaveBeenCalledTimes(1)
    // Radix's own return to the opener was taken over.
    expect(opener).not.toHaveFocus()
    await act(async () => { finish() })
  })

  it('decides the focus at pick time: a move that finishes, and a row that is gone, before the exit ends still re-home focus to the neighbour', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    // The move resolves at once, and the rerender that removes the moved row lands inside the call:
    // by the time Radix fires `onCloseAutoFocus` (after the exit) nothing is hiding any more and the
    // list no longer holds the row.
    const m = mount({ data: { items } })
    documentsApi.moveDocument.mockImplementation(async () => {
      act(() => m.update({ data: { items: [items[0], items[2]] } }))
    })
    const opener = screen.getByTestId('opener')
    opener.focus()
    await pickArchive(user, [items[1]])
    await waitFor(() => expect(notify.success).toHaveBeenCalled())
    await waitFor(() => expect(latest.movingKeys.size).toBe(0))
    await pickerGone('Move 1 item')
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenCalledWith('doc:c'))
    expect(m.focusAfterRemoval).toHaveBeenCalledTimes(1)
    // Radix's own return to the opener was taken over.
    expect(opener).not.toHaveFocus()
  })

  it('a move that fails at once brings the rows back: focus goes back to the opener, not to a neighbour', async () => {
    const user = userEvent.setup()
    // Every call rejects before the exit ends: nothing is hiding any more, and every moved row is
    // still in the list. The opener is still there, so Radix's own return to it stands.
    documentsApi.moveDocument.mockRejectedValue(rejection('Folder is locked'))
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    const m = mount({ data: { items } })
    const opener = screen.getByTestId('opener')
    opener.focus()
    await pickArchive(user, [items[1]])
    await waitFor(() => expect(notify.error).toHaveBeenCalled())
    await waitFor(() => expect(latest.movingKeys.size).toBe(0))
    await pickerGone('Move 1 item')
    await waitFor(() => expect(opener).toHaveFocus())
    expect(m.focusAfterRemoval).not.toHaveBeenCalled()
  })

  it('a picker that is cancelled hides nothing, so focus goes back to where it was', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b')]
    const m = mount({ data: { items } })
    const opener = screen.getByTestId('opener')
    opener.focus()
    act(() => latest.run('move', [items[0]]))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await pickerGone('Move 1 item')
    await waitFor(() => expect(opener).toHaveFocus())
    expect(m.focusAfterRemoval).not.toHaveBeenCalled()
    expect(documentsApi.moveDocument).not.toHaveBeenCalled()
  })

  it('Undo goes back to where the items really were, even if the open folder changed while the picker was open', async () => {
    const user = userEvent.setup()
    const m = mount()
    act(() => latest.run('move', [D1, F1]))
    await screen.findByTestId('move-picker-folder-f-9')
    // The user navigates elsewhere (history, a link) with the picker still up.
    m.update({ search: { folder: 'f-elsewhere' }, data: { cwdId: 'f-elsewhere', folder: { id: 'f-elsewhere', name: 'Elsewhere' } as Folder } })
    await user.click(screen.getByRole('button', { name: 'Archive' }))
    await user.click(screen.getByTestId('move-document-submit'))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 2 items', { undo: { onUndo: expect.any(Function) } }))

    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    documentsApi.moveDocument.mockClear()
    workspacesApi.updateFolder.mockClear()
    await settle(() => opts.undo.onUndo())
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-cur', SILENT)
    expect(workspacesApi.updateFolder).toHaveBeenCalledWith('f1', { new_parent_folder_id: 'f-cur' }, SILENT)
  })
})

describe('move', () => {
  it('hides every item at once, reports a partial failure with the server reason and an Undo that moves back only what moved', async () => {
    let failD2: (e: unknown) => void = () => {}
    documentsApi.moveDocument.mockImplementation((id: string) =>
      id === 'd2' ? new Promise((_, reject) => { failD2 = reject }) : Promise.resolve({}),
    )
    const m = mount()

    let done!: Promise<void>
    act(() => { done = latest.move([D1, D2], 'f-9') })
    await waitFor(() => expect(latest.movingKeys).toEqual(new Set(['doc:d1', 'doc:d2'])))
    expect(toast.loading).toHaveBeenCalledWith('Moving 2 items…')

    await act(async () => {
      failD2(rejection('Document is under legal hold'))
      await done
    })

    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-9', SILENT)
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d2', 'f-9', SILENT)
    expect(toast.dismiss).toHaveBeenCalledWith('progress-1')
    // ONE summary: the failed item says why, and Undo covers the one that moved.
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('1 of 2 moved, 1 failed', {
      description: 'Document is under legal hold',
      undo: { onUndo: expect.any(Function) },
    })
    expect(notify.success).not.toHaveBeenCalled()
    // Both reappear (the failed one where it was, the moved one in the folder the lists now show)...
    expect(latest.movingKeys.size).toBe(0)
    // ...and the selection is kept: the move did not fully succeed.
    expect(m.clear).not.toHaveBeenCalled()

    // The user goes elsewhere before pressing Undo: it still goes to the folder the item left.
    m.update({ search: { folder: 'f-elsewhere' }, data: { cwdId: 'f-elsewhere' } })
    documentsApi.moveDocument.mockClear()
    const { undo } = notify.error.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    await settle(() => undo.onUndo())
    expect(documentsApi.moveDocument).toHaveBeenCalledTimes(1)
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'f-cur', SILENT)
    expect(notify.success).toHaveBeenCalledWith('Moved back')
  })

  it('a full success clears the selection when the batch was the selection, says so with the count, and offers Undo', async () => {
    const m = mount({ selected: [D1, D2, D3] })
    await settle(() => latest.move([D1, D2, D3], 'f-9'))
    expect(notify.success).toHaveBeenCalledWith('Moved 3 items', { undo: { onUndo: expect.any(Function) } })
    expect(notify.error).not.toHaveBeenCalled()
    expect(m.clear).toHaveBeenCalledTimes(1)
    expect(latest.movingKeys.size).toBe(0)
  })

  it('a move where every item fails keeps the selection, offers no Undo, and still says why once', async () => {
    documentsApi.moveDocument.mockRejectedValue(rejection('Read-only licence'))
    const m = mount()
    await settle(() => latest.move([D1, D2], 'f-9'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('0 of 2 moved, 2 failed', { description: 'Read-only licence' })
    expect(m.clear).not.toHaveBeenCalled()
    expect(latest.movingKeys.size).toBe(0)
  })

  it('without a server reason the summary has no description', async () => {
    documentsApi.moveDocument.mockRejectedValue(new Error('Network Error'))
    mount()
    await settle(() => latest.move([D1], 'f-9'))
    expect(notify.error).toHaveBeenCalledWith('0 of 1 moved, 1 failed')
  })

  it('moves folders with updateFolder, silently, and Undo puts them back under the folder they were in', async () => {
    const m = mount()
    await settle(() => latest.move([F1], 'f-9'))
    expect(workspacesApi.updateFolder).toHaveBeenCalledWith('f1', { new_parent_folder_id: 'f-9' }, SILENT)
    expect(documentsApi.moveDocument).not.toHaveBeenCalled()
    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    workspacesApi.updateFolder.mockClear()
    await settle(() => opts.undo.onUndo())
    expect(workspacesApi.updateFolder).toHaveBeenCalledWith('f1', { new_parent_folder_id: 'f-cur' }, SILENT)
    expect(notify.success).toHaveBeenLastCalledWith('Moved back')
    // The folder caches (tree, crumbs, details) are refreshed by the move and by the Undo.
    expect(m.invalidatedKeys()).toContainEqual(['folder-ancestors'])
  })

  it('from the root view a folder has no parent to go back to: success without Undo', async () => {
    mount({ search: {}, data: { cwdId: 'root', folder: undefined } })
    await settle(() => latest.move([folderItem('fa')], 'f-9'))
    expect(notify.success).toHaveBeenCalledTimes(1)
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item')
  })

  it('from the root view a mixed move has no Undo either, but a mixed move where only the files moved has', async () => {
    mount({ search: {}, data: { cwdId: 'root', folder: undefined } })
    // At the root, the files sit in the root folder; the folders have no parent.
    const R1 = fileItem('r1', { folder_id: 'root' })
    const R2 = fileItem('r2', { folder_id: 'root' })
    await settle(() => latest.move([R1, folderItem('fa')], 'f-9'))
    expect(notify.success).toHaveBeenLastCalledWith('Moved 2 items')

    // The folder fails: only the file moved, and a file has the root folder to go back to.
    workspacesApi.updateFolder.mockRejectedValue(rejection('Cannot move a folder into itself'))
    await settle(() => latest.move([R2, folderItem('fb')], 'f-9'))
    const [message, opts] = notify.error.mock.calls[0] as [string, { undo?: { onUndo: () => Promise<void> } }]
    expect(message).toBe('1 of 2 moved, 1 failed')
    documentsApi.moveDocument.mockClear()
    await settle(() => opts.undo!.onUndo())
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('r2', 'root', SILENT)
    expect(workspacesApi.updateFolder).toHaveBeenCalledTimes(2) // the two tries to move, none to go back
  })

  it('a failed Undo says how many could not go back, with the reason', async () => {
    const m = mount()
    await settle(() => latest.move([D1, D2, D3], 'f-9'))
    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    documentsApi.moveDocument.mockImplementation((id: string) => (id === 'd1' ? Promise.reject(rejection('Target folder is gone')) : Promise.resolve({})))
    await settle(() => opts.undo.onUndo())
    expect(notify.error).toHaveBeenCalledWith("1 item couldn't be moved back", { description: 'Target folder is gone' })
    expect(m.invalidatedKeys().length).toBeGreaterThan(0)
  })

  // The top level shows what is inside the root folder, so a folder moved there is on it.
  it('moves a folder to the top level, into the root folder, with the documents beside it', async () => {
    mount()
    await settle(() => latest.move([D1, F1], 'root'))
    expect(documentsApi.moveDocument).toHaveBeenCalledWith('d1', 'root', SILENT)
    expect(workspacesApi.updateFolder).toHaveBeenCalledWith('f1', { new_parent_folder_id: 'root' }, SILENT)
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('refreshes the documents, the folder lists and counts, the workspace and the open folder', async () => {
    const m = mount()
    await settle(() => latest.move([D1], 'f-9'))
    expect(m.invalidatedKeys()).toEqual(
      expect.arrayContaining([['documents'], ['folder'], ['folders', 'ws-1'], ['workspace', 'ws-1']]),
    )
    // Documents only: the folder tree is not rebuilt.
    expect(m.invalidatedKeys()).not.toContainEqual(['folder-ancestors'])
  })

  it('refreshes even when every call failed: the lists show the truth', async () => {
    documentsApi.moveDocument.mockRejectedValue(new Error('x'))
    const m = mount()
    await settle(() => latest.move([D1], 'f-9'))
    expect(m.invalidatedKeys()).toContainEqual(['documents'])
  })

  it('keeps the moved items hidden until the lists have been read again, and un-hides the ones that stayed at once', async () => {
    documentsApi.moveDocument.mockImplementation((id: string) => (id === 'd2' ? Promise.reject(rejection('no')) : Promise.resolve({})))
    const m = mount()
    const releases: (() => void)[] = []
    vi.spyOn(m.qc, 'invalidateQueries').mockImplementation(() => new Promise<void>((resolve) => { releases.push(resolve) }))
    let done!: Promise<void>
    act(() => { done = latest.move([D1, D2], 'f-9') })
    // The failed d2 is back; d1 moved, and stays hidden while the lists refresh.
    await waitFor(() => expect(latest.movingKeys).toEqual(new Set(['doc:d1'])))
    expect(notify.error).toHaveBeenCalled()
    await act(async () => {
      releases.forEach((release) => release())
      await done
    })
    expect(latest.movingKeys.size).toBe(0)
  })

  it('does not take an item that is already on its way a second time', async () => {
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    mount()
    let first!: Promise<void>
    act(() => { first = latest.move([D1], 'f-9') })
    await waitFor(() => expect(latest.movingKeys.size).toBe(1))
    await settle(() => latest.move([D1], 'f-7'))
    expect(documentsApi.moveDocument).toHaveBeenCalledTimes(1)
    await act(async () => {
      finish()
      await first
    })
  })

  it('leaves alone a selection that is no longer the batch: the user went to another folder meanwhile', async () => {
    let finish: () => void = () => {}
    documentsApi.moveDocument.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}) }))
    const m = mount({ selected: [D1] })
    let done!: Promise<void>
    act(() => { done = latest.move([D1], 'f-9') })
    await waitFor(() => expect(latest.movingKeys.size).toBe(1))
    m.update({ search: { folder: 'f-elsewhere' }, data: { cwdId: 'f-elsewhere' } })
    m.sel.selected = new Set(['doc:other']) // what is selected in the new folder
    await act(async () => {
      finish()
      await done
    })
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item', expect.anything())
    expect(m.clear).not.toHaveBeenCalled()
  })

  it('runs five calls at a time', async () => {
    let running = 0
    let peak = 0
    documentsApi.moveDocument.mockImplementation(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      return {}
    })
    mount()
    await settle(() => latest.move(Array.from({ length: 12 }, (_, i) => fileItem(`m${i}`)), 'f-9'))
    expect(peak).toBe(5)
    expect(documentsApi.moveDocument).toHaveBeenCalledTimes(12)
  })
})

describe('move: where an item goes back to', () => {
  it('is read from the item: a file\'s own folder, a folder\'s own parent, whatever is open', async () => {
    mount({ search: { folder: 'f-open-now' }, data: { cwdId: 'f-open-now' } })
    await settle(() => latest.move([fileItem('x', { folder_id: 'f-real-file' }), folderItem('y', { parent_folder_id: 'f-real-parent' })], 'f-9'))
    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    await settle(() => opts.undo.onUndo())
    expect(documentsApi.moveDocument).toHaveBeenLastCalledWith('x', 'f-real-file', SILENT)
    expect(workspacesApi.updateFolder).toHaveBeenLastCalledWith('y', { new_parent_folder_id: 'f-real-parent' }, SILENT)
  })

  it('an item with no known folder has nowhere to go back to: the move is reported without Undo', async () => {
    mount()
    await settle(() => latest.move([fileItem('x', { folder_id: undefined })], 'f-9'))
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item')
    notify.success.mockClear()
    await settle(() => latest.move([fileItem('z', { folder_id: '' })], 'f-9'))
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item')
  })

  it('the wire\'s other parent key counts for a folder', async () => {
    mount()
    await settle(() => latest.move([folderItem('y', { parent_id: 'f-old' })], 'f-9'))
    const opts = notify.success.mock.calls[0][1] as { undo: { onUndo: () => Promise<void> } }
    await settle(() => opts.undo.onUndo())
    expect(workspacesApi.updateFolder).toHaveBeenLastCalledWith('y', { new_parent_folder_id: 'f-old' }, SILENT)
  })
})

describe('move: nothing stays hidden, whatever breaks', () => {
  it('a toast that throws after the calls still un-hides the items and says it could not finish', async () => {
    notify.success.mockImplementationOnce(() => {
      throw new Error('toast broke')
    })
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.move([D1, D2], 'f-9')) // does not reject
    expect(latest.movingKeys.size).toBe(0)
    expect(notify.error).toHaveBeenCalledWith("Couldn't move the items")
    expect(m.invalidatedKeys()).toContainEqual(['documents'])
  })

  it('lists that cannot be read again do not keep the moved items hidden either, and the move that was reported is not reported again as failed', async () => {
    const m = mount()
    vi.spyOn(m.qc, 'invalidateQueries').mockRejectedValue(new Error('offline'))
    await settle(() => latest.move([D1], 'f-9'))
    expect(latest.movingKeys.size).toBe(0)
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item', { undo: { onUndo: expect.any(Function) } })
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('a throw after the success toast adds no failure toast: the user was already told, truthfully', async () => {
    const m = mount({ selected: [D1] })
    m.clear.mockImplementation(() => {
      throw new Error('selection broke')
    })
    await settle(() => latest.move([D1], 'f-9')) // does not reject
    expect(notify.success).toHaveBeenCalledTimes(1)
    expect(notify.error).not.toHaveBeenCalled()
    expect(latest.movingKeys.size).toBe(0)
    // The lists are still read again, silently.
    expect(m.invalidatedKeys()).toContainEqual(['documents'])
  })

  it('a throw after the partial-failure toast does not add a second one either', async () => {
    documentsApi.moveDocument.mockRejectedValueOnce(rejection('Locked by a retention rule'))
    const m = mount({ selected: [D1, D2] })
    vi.spyOn(m.qc, 'invalidateQueries').mockRejectedValue(new Error('offline'))
    await settle(() => latest.move([D1, D2], 'f-9'))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).not.toHaveBeenCalledWith("Couldn't move the items")
    expect(latest.movingKeys.size).toBe(0)
  })

  it('the progress toast is dismissed even when dismissing it the first time throws', async () => {
    toast.dismiss.mockImplementationOnce(() => {
      throw new Error('toaster gone')
    })
    mount()
    await settle(() => latest.move([D1], 'f-9'))
    expect(toast.dismiss).toHaveBeenCalledTimes(2)
    expect(toast.dismiss).toHaveBeenLastCalledWith('progress-1')
    expect(latest.movingKeys.size).toBe(0)
  })
})

describe('the selection is cleared only when the batch was the selection', () => {
  it('a move of one unselected row (a drag) leaves the selection alone', async () => {
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.move([D3], 'f-9'))
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item', expect.anything())
    expect(m.clear).not.toHaveBeenCalled()
  })

  it('a move of part of the selection leaves it alone too', async () => {
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.move([D1], 'f-9'))
    expect(m.clear).not.toHaveBeenCalled()
  })

  it('a move of exactly the selection clears it, whatever the order', async () => {
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.move([D2, D1], 'f-9'))
    expect(m.clear).toHaveBeenCalledTimes(1)
  })

  it('a delete of an unselected row (its context menu) leaves the selection alone', async () => {
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.remove([D3]))
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item to Trash')
    expect(m.clear).not.toHaveBeenCalled()
  })

  it('a delete of exactly the selection clears it', async () => {
    const m = mount({ selected: [D1, D2] })
    await settle(() => latest.remove([D1, D2]))
    expect(m.clear).toHaveBeenCalledTimes(1)
  })

  it('a delete that failed never clears it', async () => {
    documentsApi.deleteDocument.mockRejectedValue(rejection('Held'))
    const m = mount({ selected: [D1] })
    await settle(() => latest.remove([D1]))
    expect(m.clear).not.toHaveBeenCalled()
  })
})

describe('remove', () => {
  it('confirming deletes the documents and the folders, silently, and says where they went', async () => {
    const user = userEvent.setup()
    const m = mount({ data: { items: [D1, F1] }, selected: [D1, F1] })
    act(() => latest.run('delete', [D1, F1]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(documentsApi.deleteDocument).toHaveBeenCalledWith('d1', SILENT))
    expect(workspacesApi.deleteFolder).toHaveBeenCalledWith('f1', SILENT)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Moved 2 items to Trash'))
    expect(m.clear).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(toast.loading).toHaveBeenCalledWith('Deleting 0 of 2…')
    expect(toast.loading).toHaveBeenLastCalledWith('Deleting 2 of 2…', { id: 'progress-1' })
    expect(toast.dismiss).toHaveBeenCalledWith('progress-1')
  })

  it('refreshes the documents, the folder caches (a folder went) and both halves of the Trash', async () => {
    const m = mount()
    await settle(() => latest.remove([D1, F1]))
    expect(m.invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ['documents'], ['folder'], ['folders', 'ws-1'], ['workspace', 'ws-1'], ['folder-ancestors'],
        ['my-trash'], ['admin-trash'], ['admin-trash-folders'],
      ]),
    )
  })

  it('documents only: no folder caches', async () => {
    const m = mount()
    await settle(() => latest.remove([D1]))
    expect(m.invalidatedKeys()).toContainEqual(['my-trash'])
    expect(m.invalidatedKeys()).not.toContainEqual(['folder-ancestors'])
  })

  it('a partial failure: one summary with the first reason, the selection kept', async () => {
    workspacesApi.deleteFolder.mockRejectedValue(rejection('Folder is not empty'))
    const m = mount()
    await settle(() => latest.remove([D1, D2, F1]))
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('2 of 3 deleted, 1 failed', { description: 'Folder is not empty' })
    expect(notify.success).not.toHaveBeenCalled()
    expect(m.clear).not.toHaveBeenCalled()
    // What went is still refreshed.
    expect(m.invalidatedKeys()).toContainEqual(['my-trash'])
  })

  it('numbers in the summary are formatted', async () => {
    mount()
    const items = Array.from({ length: 1200 }, (_, i) => fileItem(`x${i}`))
    documentsApi.deleteDocument.mockImplementation((id: string) => (id === 'x0' ? Promise.reject(rejection('Held')) : Promise.resolve()))
    await settle(() => latest.remove(items))
    expect(notify.error).toHaveBeenCalledWith('1,199 of 1,200 deleted, 1 failed', { description: 'Held' })
  })

  it('the dialog stays through the delete and ignores Escape meanwhile', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    documentsApi.deleteDocument.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    mount()
    act(() => latest.run('delete', [D1]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(documentsApi.deleteDocument).toHaveBeenCalled())
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await act(async () => { finish() })
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('moves focus to the next remaining item when the confirmation closes (PF-14)', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    const m = mount({ data: { items } })
    const opener = screen.getByTestId('opener')
    opener.focus()
    act(() => latest.run('delete', [items[1]]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenCalledWith('doc:c'))
    expect(m.focusAfterRemoval).toHaveBeenCalledTimes(1)
    // Focus was taken over: it did not go back to the opener (a row that is gone by now).
    expect(opener).not.toHaveFocus()
  })

  it('deleting the last item focuses the one before it; deleting everything focuses the list (null)', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b')]
    const m = mount({ data: { items } })
    act(() => latest.run('delete', [items[1]]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenLastCalledWith('doc:a'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    act(() => latest.run('delete', items))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenLastCalledWith(null))
  })

  it('when nothing could be deleted, focus goes back to where it was (the default)', async () => {
    const user = userEvent.setup()
    documentsApi.deleteDocument.mockRejectedValue(rejection('Held'))
    const m = mount({ data: { items: [D1, D2] } })
    const opener = screen.getByTestId('opener')
    opener.focus()
    act(() => latest.run('delete', [D1]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(m.focusAfterRemoval).not.toHaveBeenCalled()
  })
})

describe('remove: the focus target belongs to its confirmation', () => {
  it('a delete outside any confirmation leaves nothing behind for a cancelled one to find', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    const m = mount({ data: { items } })
    await settle(() => latest.remove([items[1]])) // e.g. called straight from the details pane
    expect(notify.success).toHaveBeenCalledWith('Moved 1 item to Trash')

    const opener = screen.getByTestId('opener')
    opener.focus()
    act(() => latest.run('delete', [items[0]]))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // Not "the item after b": nothing was confirmed, so focus goes back where it was.
    await waitFor(() => expect(opener).toHaveFocus())
    expect(m.focusAfterRemoval).not.toHaveBeenCalled()
  })

  it('a confirmation that removes nothing does not reuse the target of an earlier one', async () => {
    const user = userEvent.setup()
    const items = [fileItem('a'), fileItem('b'), fileItem('c')]
    const m = mount({ data: { items } })
    act(() => latest.run('delete', [items[1]]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(m.focusAfterRemoval).toHaveBeenCalledWith('doc:c'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())

    m.focusAfterRemoval.mockClear()
    documentsApi.deleteDocument.mockRejectedValue(rejection('Held'))
    const opener = screen.getByTestId('opener')
    opener.focus()
    act(() => latest.run('delete', [items[0]]))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(notify.error).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(m.focusAfterRemoval).not.toHaveBeenCalled()
  })
})

describe('focusTargetAfterRemoval', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((id) => fileItem(id))
  const target = (...gone: string[]) => focusTargetAfterRemoval(list, new Set(gone.map((id) => `doc:${id}`)))

  it.each([
    [['c'], 'doc:d'],
    [['b', 'c'], 'doc:d'],
    [['b', 'd'], 'doc:e'],
    [['e'], 'doc:d'],
    [['d', 'e'], 'doc:c'],
    [['a', 'e'], 'doc:d'],
    [['a'], 'doc:b'],
    [['a', 'b', 'c', 'd', 'e'], null],
    [[], null],
  ] as [string[], string | null][])('removing %j focuses %s', (gone, expected) => {
    expect(target(...gone)).toBe(expected)
  })

  it('takes the keys as an array too', () => {
    expect(focusTargetAfterRemoval(list, ['doc:a'])).toBe('doc:b')
  })
})

describe('download', () => {
  const anchors: HTMLAnchorElement[] = []

  afterEach(() => {
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    anchors.length = 0
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = create(tag)
      if (tag === 'a') el.click = () => { anchors.push(el as HTMLAnchorElement) }
      return el
    })
    documentsApi.getVersions.mockImplementation((id: string) => Promise.resolve([{ id: `v-${id}`, version_number: 1 }]))
    documentsApi.getDownloadURL.mockImplementation((id: string, vid: string) => Promise.resolve({ url: `https://signed.example/${id}/${vid}`, expires_at: '' }))
  })

  it('one file: the latest version\'s signed URL by anchor, silently, with no toast', async () => {
    mount()
    await settle(() => latest.download([D1]))
    expect(documentsApi.getVersions).toHaveBeenCalledWith('d1', SILENT)
    expect(documentsApi.getDownloadURL).toHaveBeenCalledWith('d1', 'v-d1', SILENT)
    expect(anchors.map((a) => a.href)).toEqual(['https://signed.example/d1/v-d1'])
    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
    expect(toast.loading).not.toHaveBeenCalled()
  })

  it('run("download") on files downloads them', async () => {
    mount()
    await settle(async () => latest.run('download', [D1]))
    await waitFor(() => expect(anchors).toHaveLength(1))
  })

  it('one file without content, or one that cannot be read, is reported once', async () => {
    documentsApi.getVersions.mockResolvedValueOnce([])
    mount()
    await settle(() => latest.download([D1]))
    expect(notify.error).toHaveBeenLastCalledWith('This file has no uploaded content yet')
    documentsApi.getVersions.mockRejectedValueOnce(rejection('Access denied by policy'))
    await settle(() => latest.download([D1]))
    expect(notify.error).toHaveBeenLastCalledWith('Access denied by policy')
    expect(notify.error).toHaveBeenCalledTimes(2)
    expect(anchors).toHaveLength(0)
  })

  it('folders in the list are left out of a direct call; nothing to download means nothing happens', async () => {
    mount()
    await settle(() => latest.download([F1]))
    expect(documentsApi.getVersions).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('several files: one after another with a 400 ms gap, a progress toast, one summary', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      mount()
      let done!: Promise<void>
      act(() => { done = latest.download([D1, D2, D3]) })
      await vi.advanceTimersByTimeAsync(0)
      expect(anchors).toHaveLength(1)
      expect(toast.loading).toHaveBeenCalledWith('Preparing download 0 of 3…')
      expect(toast.loading).toHaveBeenLastCalledWith('Preparing download 1 of 3…', { id: 'progress-1' })

      await vi.advanceTimersByTimeAsync(399)
      expect(anchors).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(anchors).toHaveLength(2)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(400)
        await done
      })
      expect(anchors).toHaveLength(3)
      expect(toast.dismiss).toHaveBeenCalledWith('progress-1')
      expect(notify.success).toHaveBeenCalledWith('Started 3 downloads')
      expect(notify.error).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('several files, some failing: one summary with the first reason', async () => {
    documentsApi.getVersions.mockImplementation((id: string) =>
      id === 'd2' ? Promise.reject(rejection('Access denied by policy')) : id === 'd3' ? Promise.resolve([]) : Promise.resolve([{ id: `v-${id}`, version_number: 1 }]),
    )
    mount()
    await settle(() => latest.download([D1, D2, D3]))
    expect(anchors).toHaveLength(1)
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('1 of 3 downloads started, 2 failed', { description: 'Access denied by policy' })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('several files with no content: the summary says that', async () => {
    documentsApi.getVersions.mockResolvedValue([])
    mount()
    await settle(() => latest.download([D1, D2]))
    expect(notify.error).toHaveBeenCalledWith('0 of 2 downloads started, 2 failed', { description: 'This file has no uploaded content yet' })
  })
})

describe('exportMetadata', () => {
  it('saves the metadata of the files as NDJSON, and says how many', () => {
    mount()
    act(() => latest.exportMetadata([D1, F1, D2]))
    expect(downloadNdjson).toHaveBeenCalledWith([D1.doc, D2.doc], 'export-2-documents.ndjson')
    expect(notify.success).toHaveBeenCalledWith('Exported metadata for 2 files')
  })

  it('run("export") on a selection with a folder exports the files', () => {
    mount()
    act(() => latest.run('export', [F1, D1]))
    expect(downloadNdjson).toHaveBeenCalledWith([D1.doc], 'export-1-documents.ndjson')
    expect(notify.success).toHaveBeenCalledWith('Exported metadata for 1 file')
  })

  it('no files, no export', () => {
    mount()
    act(() => latest.exportMetadata([F1]))
    expect(downloadNdjson).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
  })
})

describe('newNote', () => {
  it('creates a note in the open folder and opens it in the editor', async () => {
    documentsApi.createNote.mockResolvedValue({ id: 'note-1' })
    mount({ data: { cwdId: 'root' } })
    await settle(() => latest.newNote())
    expect(documentsApi.createNote).toHaveBeenCalledWith({ workspace_id: 'ws-1', folder_id: 'root', doc_type: 'note' }, SILENT)
    expect(navigate).toHaveBeenCalledWith({
      to: '/workspaces/$workspaceId/documents/$documentId',
      params: { workspaceId: 'ws-1', documentId: 'note-1' },
      search: { doctype: 'note' },
    })
  })

  // The lists stay fresh for a minute, so without this the note is missing from the folder it was
  // just made in when the user comes back from the editor.
  it('the folder lists the new note when the user comes back', async () => {
    documentsApi.createNote.mockResolvedValue({ id: 'note-1' })
    const m = mount({ data: { cwdId: 'root' } })
    await settle(() => latest.newNote())
    expect(m.invalidatedKeys().some((key) => key[0] === 'documents')).toBe(true)
  })

  it('a note that cannot be created is reported once and opens nothing', async () => {
    documentsApi.createNote.mockRejectedValue(rejection('Read-only licence'))
    mount()
    await settle(() => latest.newNote())
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith('Read-only licence')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('without a folder to put it in, nothing is created', async () => {
    mount({ data: { cwdId: null } })
    await settle(() => latest.newNote())
    expect(documentsApi.createNote).not.toHaveBeenCalled()
  })

  it('run("newNote") creates one', async () => {
    documentsApi.createNote.mockResolvedValue({ id: 'note-2' })
    mount()
    act(() => latest.run('newNote', []))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
  })
})
