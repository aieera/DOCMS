import { act, screen, waitFor, within } from '@testing-library/react'
import { Profiler, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toFileItem, toFolderItem, type ExplorerItem } from '@/components/explorer/explorerItem'
import { PANE_FOCUSABLE } from '@/hooks/explorer/useExplorerKeyboard'
import { formatFileSize as formatBytes } from '@/lib/formatters'
import type { Document, Folder } from '@/types/api'
import { axeInModes, fakeExplorer, makeDoc, makeFolder, renderWithExplorer, type DeepPartial } from '../../__tests__/harness'
import { ExplorerContext, type ExplorerContextValue } from '../../ExplorerProvider'
import { ExplorerPane } from '../ExplorerPane'

// The pane picks FilePane, FolderPane or MultiPane from the selection and holds the file pane's tab.
// The three panes' own tests cover what each says; here: which one is drawn, the `Details` landmark
// in every mode, the tab that survives the selection and resets with the folder, and the loading
// and failed states. The APIs the panes call are mocked, as their own tests do.

const activity = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: activity }))
vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn(), reviewTagSuggestions: vi.fn() }))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: vi.fn(),
  restoreVersion: vi.fn(),
  updateDocument: vi.fn(),
}))
vi.mock('@/hooks/useUpload', () => ({ useUpload: () => ({ uploadVersion: vi.fn(), uploadFiles: vi.fn() }) }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
const admin = vi.hoisted(() => ({ getAuditLog: vi.fn() }))
vi.mock('@/api/admin', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/admin')>()), ...admin }))

import { getVersions } from '@/api/documents'
import { listTagSuggestions } from '@/api/intelligence'

beforeEach(() => {
  activity.mockReset().mockReturnValue({ data: { nodes: [] }, isLoading: false, isError: false })
  vi.mocked(listTagSuggestions).mockReset().mockResolvedValue({ suggestions: [] } as never)
  vi.mocked(getVersions).mockReset().mockResolvedValue([] as never)
  admin.getAuditLog.mockReset().mockResolvedValue({ events: [] })
})

/** A size as the DOM reads it for a matcher: the formatter glues its number to the unit with a no-break space. */
const formatFileSize = (bytes: number) => formatBytes(bytes).replace(/\u00A0/g, ' ')

/** A file as the gateway sends it: the size is a string. */
const doc = (id: string, over: Partial<Document> = {}) =>
  makeDoc({ id, title: `${id}.pdf`, total_size_bytes: '1024' as unknown as number, description: `About ${id}`, ...over })

const A = toFileItem(doc('a'))
const B = toFileItem(doc('b'))
const C = toFileItem(doc('c'))
const FOLDER: Folder = makeFolder({ id: 'f1', name: 'Contracts', document_count: 4, child_folder_count: 2 })
const FOLDER_ITEM = toFolderItem(FOLDER)
const OPEN_FOLDER = makeFolder({ id: 'f-open', name: 'Vendors' })

const selecting = (...items: ExplorerItem[]): DeepPartial<ExplorerContextValue> => ({
  data: { items: [A, B, C, FOLDER_ITEM] },
  selection: { selected: new Set(items.map((i) => i.key)) },
})

const pane = (value: DeepPartial<ExplorerContextValue> = {}, opts: Parameters<typeof renderWithExplorer>[1] = {}) =>
  renderWithExplorer(<ExplorerPane />, { value, ...opts })

const details = () => screen.getByRole('complementary', { name: 'Details' })

describe('ExplorerPane: which pane', () => {
  it('describes the workspace at the root when nothing is selected', async () => {
    await pane({ data: { items: [A, B], workspace: { id: 'ws-1', name: 'Legal', document_count: 2, member_count: 1, created_at: '2026-01-01T09:00:00Z' } } })
    expect(screen.getByRole('heading', { level: 2, name: 'Legal' })).toBeInTheDocument()
    expect(within(details()).getByText('Workspaces')).toBeInTheDocument()
    expect(screen.getByText(/Select a file to see its preview/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument()
  })

  it('describes the open folder when nothing is selected (the former "renders nothing when there is no selection")', async () => {
    await pane({ search: { folder: 'f-open' }, data: { folder: OPEN_FOLDER, cwdId: 'f-open', items: [A] } })
    expect(screen.getByRole('heading', { level: 2, name: 'Vendors' })).toBeInTheDocument()
    expect(screen.getByText(/Select a file to see its preview/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument()
  })

  it('describes one selected folder, with a way to open it', async () => {
    const { user, value } = await pane(selecting(FOLDER_ITEM))
    expect(screen.getByRole('heading', { level: 2, name: 'Contracts' })).toBeInTheDocument()
    expect(screen.getByText('6 items')).toBeInTheDocument()
    expect(screen.queryByText(/Select a file to see its preview/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open folder' }))
    expect(value.openItem).toHaveBeenCalledWith(FOLDER_ITEM)
  })

  it('describes one selected file with its tabs', async () => {
    await pane(selecting(A))
    expect(screen.getByRole('heading', { level: 2, name: 'a.pdf' })).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Details', 'Activity', 'Versions'])
    expect(screen.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true')
  })

  it('describes several together', async () => {
    await pane(selecting(A, B, FOLDER_ITEM))
    expect(screen.getByRole('heading', { level: 2, name: '3 items selected' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download 2 files' })).toBeInTheDocument()
  })

  it('counts the whole selection, including an item a move is hiding from the list', async () => {
    // `visibleItems` (what the list draws) lacks C; the selection, and what its buttons act on, still has it.
    const { user, value } = await pane({ ...selecting(A, B, C), visibleItems: [A, B] })
    expect(screen.getByRole('heading', { level: 2, name: '3 items selected' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Download 3 files' }))
    expect(value.actions.run).toHaveBeenCalledWith('download', [A, B, C])
  })

  it('sums string sizes in the multi-selection pane ("1024" and "1024")', async () => {
    await pane(selecting(A, B))
    expect(screen.getByText(`${formatFileSize(2048)} in total`)).toBeInTheDocument()
  })
})

describe('ExplorerPane: the Details landmark', () => {
  const modes: [string, DeepPartial<ExplorerContextValue>][] = [
    ['nothing selected at the root', {}],
    ['nothing selected in a folder', { search: { folder: 'f-open' }, data: { folder: OPEN_FOLDER, cwdId: 'f-open' } }],
    ['one folder', selecting(FOLDER_ITEM)],
    ['one file', selecting(A)],
    ['several items', selecting(A, B)],
    ['a folder that is still opening', { search: { folder: 'f-open' }, data: { folderSettled: false, cwdName: '', cwdId: 'f-open' } }],
    ['a folder that cannot be opened', { search: { folder: 'f-open' }, data: { folderFailure: 'forbidden', cwdId: 'f-open' } }],
  ]

  it.each(modes)('is there, once, with %s', async (_name, value) => {
    await pane(value)
    expect(screen.getAllByRole('complementary')).toHaveLength(1)
    expect(details()).toBeInTheDocument()
  })

  it('is named in Arabic in the app\'s language', async () => {
    await pane(selecting(FOLDER_ITEM), { lang: 'ar' })
    expect(screen.getByRole('complementary', { name: 'التفاصيل' })).toBeInTheDocument()
  })

  it('is 340px wide beside the list in every mode, as the file pane is', async () => {
    await pane(selecting(FOLDER_ITEM))
    expect(details()).toHaveClass('min-[901px]:w-[340px]')
  })
})

describe('ExplorerPane: loading and failure', () => {
  /** What is not ready about a folder: it has not answered, its folder lists are loading, or its name is not known yet. */
  const notReady: [string, DeepPartial<ExplorerContextValue>['data']][] = [
    ['the folder has not answered', { folderSettled: false, cwdName: '' }],
    ['the folder lists are loading', { isFoldersLoading: true }],
    ['the folder\'s name is not known yet', { cwdName: '', folder: undefined }],
  ]

  it.each(notReady)('draws a preview block and three lines while %s, with none of the selection\'s or the folder\'s contents', async (_why, data) => {
    const { container } = await pane({ ...selecting(A), data: { items: [A], folder: OPEN_FOLDER, cwdId: 'f-open', ...data } })
    expect(screen.getByTestId('explorer-pane-loading')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(4)
    expect(container.querySelector('.h-44')).not.toBeNull()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.queryByText(/Select a file to see its preview/)).not.toBeInTheDocument()
  })

  it('draws the contents again once the folder is ready', async () => {
    function Host() {
      const [ready, setReady] = useState(false)
      const value = fakeExplorer({ ...selecting(A), data: { items: [A, B, C, FOLDER_ITEM], folderSettled: ready } })
      return (
        <ExplorerContext.Provider value={value}>
          <button type="button" onClick={() => setReady(true)}>
            ready
          </button>
          <ExplorerPane />
        </ExplorerContext.Provider>
      )
    }
    const { user } = await renderWithExplorer(<Host />)
    expect(screen.queryByRole('heading', { name: 'a.pdf' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'ready' }))
    expect(screen.getByRole('heading', { level: 2, name: 'a.pdf' })).toBeInTheDocument()
  })

  describe('while the file list loads or reloads (the folder is ready)', () => {
    // `isLoading` is the LIST's: a new sort or search, or the first page. None of it changes what the
    // pane says about the selection or the folder, so none of it takes the pane away.
    const listLoading: DeepPartial<ExplorerContextValue>['data'] = { isLoading: true, folderSettled: true, isFoldersLoading: false }

    it.each<[string, DeepPartial<ExplorerContextValue>]>([
      ['nothing selected', { data: { ...listLoading, items: [] } }],
      ['one folder', { ...selecting(FOLDER_ITEM), data: { ...listLoading, items: [A, B, C, FOLDER_ITEM] } }],
      ['one file', { ...selecting(A), data: { ...listLoading, items: [A, B, C, FOLDER_ITEM] } }],
      ['several items', { ...selecting(A, B), data: { ...listLoading, items: [A, B, C, FOLDER_ITEM] } }],
    ])('keeps the pane for %s', async (_name, value) => {
      await pane(value)
      expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()
      expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
    })

    it('keeps the very same file pane, its Activity tab and its description field, through a list that reloads', async () => {
      function Host() {
        const [reloading, setReloading] = useState(false)
        const value = fakeExplorer({ ...selecting(A), data: { items: [A, B, C, FOLDER_ITEM], isLoading: reloading, folderSettled: true, isFoldersLoading: false } })
        return (
          <ExplorerContext.Provider value={value}>
            <button type="button" onClick={() => setReloading((r) => !r)}>
              toggle reload
            </button>
            <ExplorerPane />
          </ExplorerContext.Provider>
        )
      }
      const { user } = await renderWithExplorer(<Host />)
      await user.click(screen.getByRole('tab', { name: 'Details' }))
      const field = screen.getByRole('textbox', { name: 'Description' })
      const heading = screen.getByRole('heading', { level: 2, name: 'a.pdf' })

      await user.click(screen.getByRole('button', { name: 'toggle reload' }))
      expect(screen.getByRole('textbox', { name: 'Description' })).toBe(field)
      expect(screen.getByRole('heading', { level: 2, name: 'a.pdf' })).toBe(heading)

      await user.click(screen.getByRole('tab', { name: 'Activity' }))
      await user.click(screen.getByRole('button', { name: 'toggle reload' }))
      expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()
    })
  })

  // The settled states with nothing to describe: the Details landmark stays, empty, and the skeleton
  // (which would wait for a name that is never coming) does not. A selected file or folder is still described.
  const settledEmpty: [string, DeepPartial<ExplorerContextValue>][] = [
    ['the workspace cannot be opened (403)', { data: { workspaceFailure: 'forbidden', cwdName: '' } }],
    ['the workspace is not found (404)', { data: { workspaceFailure: 'not-found', cwdName: '' } }],
    ['the workspace read failed with a server error', { data: { cwdName: '', error: new Error('500') } }],
    ['the open folder failed with a server error', { search: { folder: 'f-open' }, data: { cwdId: 'f-open', cwdName: '', error: new Error('500') } }],
  ]

  it.each(settledEmpty)('settles to an empty Details landmark when %s, never a permanent skeleton', async (_why, value) => {
    await pane(value)
    expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.queryByText(/Select a file to see its preview/)).not.toBeInTheDocument()
    expect(details()).toBeInTheDocument()
  })

  it('still draws a failed workspace\'s empty landmark while the folder lists are loading (nothing is coming)', async () => {
    await pane({ data: { workspaceFailure: 'forbidden', cwdName: '', isFoldersLoading: true, folderSettled: false } })
    expect(screen.queryByTestId('explorer-pane-loading')).not.toBeInTheDocument()
  })

  it('keeps the skeleton while the open folder has not answered, whatever the list says', async () => {
    await pane({ search: { folder: 'f-open' }, data: { cwdId: 'f-open', cwdName: '', folderSettled: false, error: new Error('500') } })
    expect(screen.getByTestId('explorer-pane-loading')).toBeInTheDocument()
  })

  it('describes the folder when only the file list failed: its name is known', async () => {
    await pane({ search: { folder: 'f-open' }, data: { folder: OPEN_FOLDER, cwdId: 'f-open', error: new Error('500') } })
    expect(screen.getByRole('heading', { level: 2, name: 'Vendors' })).toBeInTheDocument()
  })

  it('describes the selected file even when the open folder\'s own read failed', async () => {
    await pane({ ...selecting(A), search: { folder: 'f-open' }, data: { items: [A], cwdId: 'f-open', cwdName: '', error: new Error('500') } })
    expect(screen.getByRole('heading', { level: 2, name: 'a.pdf' })).toBeInTheDocument()
  })

  it('describes nothing for a folder that cannot be opened, not the workspace under its name', async () => {
    await pane({ search: { folder: 'f-open' }, data: { folderFailure: 'not-found', cwdId: 'f-open' } })
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(screen.queryByText(/Select a file to see its preview/)).not.toBeInTheDocument()
    expect(details()).toBeInTheDocument()
  })
})

describe('ExplorerPane: the file pane\'s tab', () => {
  /** A pane under a context the test drives: the selection and the open folder, by buttons. */
  function Host() {
    const [selected, setSelected] = useState<ExplorerItem[]>([A])
    const [cwd, setCwd] = useState('root')
    const value = fakeExplorer({ data: { items: [A, B, C, FOLDER_ITEM], cwdId: cwd }, selection: { selected: new Set(selected.map((i) => i.key)) } })
    const choose = (name: string, ...items: ExplorerItem[]) => (
      <button type="button" onClick={() => setSelected(items)}>
        {name}
      </button>
    )
    return (
      <ExplorerContext.Provider value={value}>
        {choose('pick a', A)}
        {choose('pick b', B)}
        {choose('pick none')}
        {choose('pick folder', FOLDER_ITEM)}
        {choose('pick two', A, B)}
        <button type="button" onClick={() => setCwd('f-other')}>
          open other
        </button>
        <button type="button" onClick={() => setCwd('root')}>
          open root
        </button>
        <ExplorerPane />
      </ExplorerContext.Provider>
    )
  }

  const tab = (name: string) => screen.getByRole('tab', { name })

  it('stays on Activity when another file is selected', async () => {
    const { user } = await renderWithExplorer(<Host />)
    await user.click(tab('Activity'))
    expect(tab('Activity')).toHaveAttribute('aria-selected', 'true')

    await user.click(screen.getByRole('button', { name: 'pick b' }))
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBeInTheDocument()
    expect(tab('Activity')).toHaveAttribute('aria-selected', 'true')
    expect(activity).toHaveBeenLastCalledWith('b', undefined)
  })

  it('stays on Versions through a pass over nothing, a folder and a multi-selection', async () => {
    const { user } = await renderWithExplorer(<Host />)
    await user.click(tab('Versions'))
    for (const step of ['pick none', 'pick folder', 'pick two', 'pick b']) {
      await user.click(screen.getByRole('button', { name: step }))
    }
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBeInTheDocument()
    expect(tab('Versions')).toHaveAttribute('aria-selected', 'true')
  })

  it('goes back to Details when another folder is opened', async () => {
    const { user } = await renderWithExplorer(<Host />)
    await user.click(tab('Activity'))
    await user.click(screen.getByRole('button', { name: 'open other' }))
    expect(tab('Details')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Activity')).toHaveAttribute('aria-selected', 'false')
  })

  it('never commits the old folder\'s tab for the new folder, not even for one frame', async () => {
    // The tab is reset while rendering. Reset in an effect it would commit once with the old
    // folder's tab selected, and only then flip: this reads the DOM after every commit.
    const committed: (string | null | undefined)[] = []
    function Recorded() {
      return (
        <Profiler
          id="pane"
          onRender={() => committed.push(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent)}
        >
          <ExplorerPane />
        </Profiler>
      )
    }
    function RecordedHost() {
      const [cwd, setCwd] = useState('root')
      const value = fakeExplorer({ data: { items: [A, B, C, FOLDER_ITEM], cwdId: cwd }, selection: { selected: new Set([A.key]) } })
      return (
        <ExplorerContext.Provider value={value}>
          <button type="button" onClick={() => setCwd('f-other')}>
            open other
          </button>
          <Recorded />
        </ExplorerContext.Provider>
      )
    }
    const { user } = await renderWithExplorer(<RecordedHost />)
    await user.click(tab('Activity'))
    expect(committed[committed.length - 1]).toBe('Activity')

    committed.length = 0
    await user.click(screen.getByRole('button', { name: 'open other' }))
    expect(committed.length).toBeGreaterThan(0)
    expect(committed).not.toContain('Activity')
    expect(committed[committed.length - 1]).toBe('Details')
  })

  it('does not bring the old tab back when the first folder is reopened', async () => {
    const { user } = await renderWithExplorer(<Host />)
    await user.click(tab('Activity'))
    await user.click(screen.getByRole('button', { name: 'open other' }))
    await user.click(screen.getByRole('button', { name: 'open root' }))
    expect(tab('Details')).toHaveAttribute('aria-selected', 'true')
  })

  it('does not rebuild the file pane for another file: the description field is the same node (FilePane is not keyed)', async () => {
    const { user } = await renderWithExplorer(<Host />)
    const field = screen.getByRole('textbox', { name: 'Description' })
    expect(field).toHaveValue('About a')
    await user.type(field, ' and more')

    await user.click(screen.getByRole('button', { name: 'pick b' }))
    expect(screen.getByRole('heading', { level: 2, name: 'b.pdf' })).toBeInTheDocument()
    // The same field, not a new one: a remount (a key on the pane) would have replaced the node, and an unsent draft with it.
    expect(screen.getByRole('textbox', { name: 'Description' })).toBe(field)
  })
})

describe('ExplorerPane: the wrapper', () => {
  it('is a `display: contents` node held by the context\'s paneRef, which holds the pane for Alt+Enter to look into', async () => {
    const { value } = await pane(selecting(A))
    const wrapper = value.paneRef.current as HTMLElement
    expect(wrapper).not.toBeNull()
    expect(wrapper).toHaveClass('contents')
    expect(wrapper.contains(details())).toBe(true)
    // The first control the keyboard finds there: the file's Open link.
    expect(wrapper.querySelector<HTMLElement>(PANE_FOCUSABLE)).toBe(
      screen.getByRole('link', { name: 'Open' }),
    )
  })

  it('holds the folder pane too, whose first control is "Open folder"', async () => {
    const { value } = await pane(selecting(FOLDER_ITEM))
    const first = (value.paneRef.current as HTMLElement).querySelector<HTMLElement>(PANE_FOCUSABLE)
    expect(first).toBe(screen.getByRole('button', { name: 'Open folder' }))
  })
})

describe('ExplorerPane: accessibility', () => {
  it.each<[string, DeepPartial<ExplorerContextValue>]>([
    ['the workspace root', {}],
    ['one folder', selecting(FOLDER_ITEM)],
    ['one file', selecting(A)],
    ['several items', selecting(A, B)],
    ['a folder that is still opening', { search: { folder: 'f-open' }, data: { folderSettled: false, cwdName: '', cwdId: 'f-open' } }],
  ])('has no axe violations for %s, in light, dark and RTL', async (_name, value) => {
    await axeInModes(async (mode) => {
      const view = await pane(value, { mode })
      await waitFor(() => expect(details()).toBeInTheDocument())
      await act(async () => {})
      return view
    })
  })
})
