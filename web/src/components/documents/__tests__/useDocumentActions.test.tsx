import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { toast } from 'sonner'

import { useDocumentActions, type DocumentActionItem } from '../useDocumentActions'
import type { Document } from '@/types/api'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...rest }: { children: ReactNode } & Record<string, unknown>) => <a {...rest}>{children}</a>,
  useNavigate: () => () => {},
  useParams: () => ({}),
  createFileRoute: () => ({ component: () => null }),
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() },
}))

const deleteDocumentMock = vi.fn()
vi.mock('@/api/documents', () => ({
  updateDocument: vi.fn(),
  deleteDocument: (id: string) => deleteDocumentMock(id),
  moveDocument: vi.fn(),
  getVersions: vi.fn(),
  getDownloadURL: vi.fn(),
}))

vi.mock('@/api/client', () => ({
  readErrorMessage: (err: unknown) => {
    const d = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data
    return d?.error ?? d?.message ?? null
  },
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const downloadLatestMock = vi.fn()
vi.mock('@/lib/download', () => ({
  downloadLatest: (...a: unknown[]) => downloadLatestMock(...a),
}))

vi.mock('@/api/workspaces', () => ({ getFolders: vi.fn(() => Promise.resolve([])) }))
vi.mock('@/api/shareLinks', () => ({ createShareLink: vi.fn() }))
vi.mock('@/api/ztShare', () => ({ createZTShare: vi.fn() }))
vi.mock('@/api/tasks', () => ({ createTask: vi.fn() }))
vi.mock('../ManageAccessDialog', () => ({
  ManageAccessDialog: ({ open, resourceId }: { open: boolean; resourceId: string }) =>
    open ? <div data-testid="manage-access-dialog" data-rid={resourceId}>stub</div> : null,
}))

const doc: Document = {
  id: 'doc-1',
  tenant_id: 't-1',
  workspace_id: 'ws-1',
  folder_id: 'fld-1',
  title: 'Quarterly report',
  lifecycle_state: 'active',
  mime_type: 'application/pdf',
  total_size_bytes: 1024,
  version_count: 1,
  tags: [],
  created_by: 'u-1',
  created_by_name: 'Alice',
  created_at: '2026-05-22T00:00:00Z',
  has_thumbnail: false,
}

const CORE_IDS = ['rename', 'move', 'copy', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access', 'delete']

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

type Result = { current: { items: DocumentActionItem[] } }
const ids = (r: Result) => r.current.items.map((i) => i.id)
const byId = (r: Result, id: string) => r.current.items.find((i) => i.id === id)

function actions(d: Document = doc, opts?: Parameters<typeof useDocumentActions>[1]) {
  return renderHook(() => useDocumentActions(d, opts), { wrapper }).result
}

// `renderHook`'s `dialogs` is a snapshot of the first render, so a click cannot be followed through
// it. The harness calls the hook where React can re-render it: every item is a button, and the
// dialogs sit beside them.
function Harness({ doc: d = doc, opts }: { doc?: Document; opts?: Parameters<typeof useDocumentActions>[1] }) {
  const { items, dialogs } = useDocumentActions(d, opts)
  return (
    <>
      {items.map((it) => (
        <button key={it.id} type="button" data-testid={`item-${it.id}`} onClick={() => it.onSelect?.()}>
          {it.label}
        </button>
      ))}
      {dialogs}
    </>
  )
}
function mountHarness(props: React.ComponentProps<typeof Harness> = {}) {
  return render(<Harness {...props} />, { wrapper })
}

beforeEach(() => {
  deleteDocumentMock.mockReset()
  downloadLatestMock.mockReset()
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.message).mockClear()
})

describe('useDocumentActions: the item list', () => {
  it('lists the core actions in menu order, and Open first when there is a way to open', () => {
    expect(ids(actions())).toEqual(CORE_IDS)
    expect(ids(actions(doc, { onOpen: vi.fn() }))).toEqual(['open', ...CORE_IDS])
  })

  it('gives every core item an icon, for KebabMenu, and no icon node', () => {
    const r = actions(doc, { onOpen: vi.fn() })
    for (const item of r.current.items) {
      expect(item.icon, item.id).toBeTruthy()
      expect(item.iconNode).toBeUndefined()
    }
  })

  it('omits what hideActions names', () => {
    const r = actions(doc, { hideActions: ['download', 'share'] })
    expect(ids(r)).toEqual(['rename', 'move', 'copy', 'protect-share', 'add-to-task', 'manage-access', 'delete'])
    expect(r.current.items[r.current.items.length - 1]).toMatchObject({ id: 'delete', destructive: true, separatorBefore: true })
  })

  it('puts extras before delete, and lets hideActions hide an extra too', () => {
    const extra = actions(doc, { extraActions: [{ id: 'compare', label: 'Compare with…', onSelect: vi.fn() }] })
    expect(ids(extra).slice(-2)).toEqual(['compare', 'delete'])
    const hidden = actions(doc, {
      extraActions: [{ id: 'compare', label: 'Compare with…', onSelect: vi.fn() }],
      hideActions: ['compare'],
    })
    expect(ids(hidden)).toEqual(CORE_IDS)
  })

  it('carries an extra as it is given: its own icon node, and a dialog by default', () => {
    const node = <svg data-testid="own-icon" />
    const r = actions(doc, {
      extraActions: [
        { id: 'compare', label: 'Compare with…', iconNode: node, onSelect: vi.fn() },
        { id: 'open-original', label: 'Open original', onSelect: vi.fn(), opensDialog: false },
      ],
    })
    expect(byId(r, 'compare')).toMatchObject({ iconNode: node, opensDialog: true })
    expect(byId(r, 'open-original')?.opensDialog).toBe(false)
  })

  describe('separators', () => {
    it('has a rule before Delete, and before Rename when Open leads', () => {
      const plain = actions()
      expect(plain.current.items.filter((i) => i.separatorBefore).map((i) => i.id)).toEqual(['delete'])
      const withOpen = actions(doc, { onOpen: vi.fn() })
      expect(withOpen.current.items.filter((i) => i.separatorBefore).map((i) => i.id)).toEqual(['rename', 'delete'])
      expect(byId(withOpen, 'delete')).toMatchObject({ destructive: true })
    })

    it('computes them after hiding: the rule that guarded a hidden item moves to the next one', () => {
      const r = actions(doc, { onOpen: vi.fn(), hideActions: ['rename'] })
      expect(r.current.items.filter((i) => i.separatorBefore).map((i) => i.id)).toEqual(['move', 'delete'])
    })

    it('leaves none at the edges, and one where two would meet', () => {
      // Open and Delete only: one rule between them.
      const two = actions(doc, { onOpen: vi.fn(), hideActions: CORE_IDS.filter((id) => id !== 'delete') })
      expect(ids(two)).toEqual(['open', 'delete'])
      expect(two.current.items.filter((i) => i.separatorBefore).map((i) => i.id)).toEqual(['delete'])
      // Delete alone: nothing before it to separate it from.
      const alone = actions(doc, { hideActions: CORE_IDS.filter((id) => id !== 'delete') })
      expect(ids(alone)).toEqual(['delete'])
      expect(alone.current.items[0].separatorBefore).toBeFalsy()
      // Delete hidden: the rule before it goes too.
      const none = actions(doc, { hideActions: ['delete'] })
      expect(none.current.items.some((i) => i.separatorBefore)).toBe(false)
      // Everything hidden: no item at all.
      expect(actions(doc, { hideActions: CORE_IDS }).current.items).toEqual([])
    })
  })

  // QA 2026-11-07: the real rule is blockedByWORM. Delete is refused while the date is ahead; Move
  // and Copy are not, so they stay.
  describe('WORM-locked', () => {
    const locked = { worm_retain_until: '2099-03-01T00:00:00Z' }

    it('disables Delete with the day, from the document', () => {
      const r = actions({ ...doc, ...locked })
      expect(byId(r, 'delete')).toMatchObject({ disabled: true, description: 'WORM-locked until Mar 1, 2099 — delete is not permitted' })
      expect(byId(r, 'delete')?.onSelect).toBeUndefined()
      expect(byId(r, 'move')?.disabled).toBeFalsy()
      expect(byId(r, 'copy')?.disabled).toBeFalsy()
    })

    it('takes the viewer\'s fresher answer over the document', () => {
      const r = actions({ ...doc, ...locked }, { wormUntil: null })
      expect(byId(r, 'delete')?.disabled).toBeFalsy()
    })

    it('leaves a host command to the host', () => {
      const r = actions({ ...doc, ...locked }, { onCommand: vi.fn() })
      expect(byId(r, 'delete')?.disabled).toBeFalsy()
    })

    it('lets a lock that has run out go', () => {
      const r = actions({ ...doc, worm_retain_until: '2020-01-01T00:00:00Z' })
      expect(byId(r, 'delete')?.disabled).toBeFalsy()
    })
  })

  describe('under legal hold', () => {
    it.each(['legal_hold', 'LIFECYCLE_STATE_LEGAL_HOLD'])('disables Move, Copy and Delete in the %s wire shape, with the reason', (state) => {
      const r = actions({ ...doc, lifecycle_state: state })
      for (const id of ['move', 'copy', 'delete']) {
        expect(byId(r, id), id).toMatchObject({ disabled: true, description: expect.stringMatching(/legal hold/i) })
        expect(byId(r, id)?.onSelect, id).toBeUndefined()
      }
      expect(byId(r, 'move')?.description).toBe('Document is under legal hold — move is not permitted')
      // The backend allows renaming a held document, and the rest are not blocked.
      for (const id of ['rename', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access']) {
        expect(byId(r, id)?.disabled, id).toBeFalsy()
        expect(byId(r, id)?.onSelect, id).toBeTypeOf('function')
      }
    })

    it.each(['active', 'LIFECYCLE_STATE_ACTIVE'])('blocks nothing in the %s state', (state) => {
      const r = actions({ ...doc, lifecycle_state: state })
      for (const it of r.current.items) {
        expect(it.disabled, it.id).toBeFalsy()
        expect(it.description, it.id).toBeUndefined()
      }
    })

    it('leaves Move and Delete to the host under onCommand, but still blocks Copy', () => {
      const r = actions({ ...doc, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }, { onCommand: vi.fn() })
      for (const id of ['move', 'delete']) {
        expect(byId(r, id)?.disabled, id).toBeFalsy()
        expect(byId(r, id)?.description, id).toBeUndefined()
        expect(byId(r, id)?.onSelect, id).toBeTypeOf('function')
      }
      expect(byId(r, 'copy')).toMatchObject({ disabled: true })
    })
  })
})

describe('useDocumentActions: what an item does', () => {
  it('opens the rename dialog on the current title (through a harness that re-renders)', async () => {
    mountHarness()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('item-rename'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('rename-document-input')).toHaveValue('Quarterly report')
  })

  it('opens the copy dialog and the manage-access dialog', async () => {
    mountHarness()
    fireEvent.click(screen.getByTestId('item-copy'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(screen.getByTestId('item-manage-access'))
    expect(await screen.findByTestId('manage-access-dialog')).toHaveAttribute('data-rid', 'doc-1')
  })

  it('deletes through the confirmation', async () => {
    deleteDocumentMock.mockResolvedValue(undefined)
    mountHarness()
    fireEvent.click(screen.getByTestId('item-delete'))
    const alert = await screen.findByRole('alertdialog')
    expect(alert).toHaveTextContent('Quarterly report')
    fireEvent.click(within(alert).getByRole('button', { name: 'Move to Trash' }))
    await waitFor(() => expect(deleteDocumentMock).toHaveBeenCalledWith('doc-1'))
  })

  // A surface that shows the deleted document itself (the viewer) leaves it once the delete has
  // landed, and the document's own query goes stale (final review C-I-3, B-M6).
  it('calls onDeleted once the delete has landed, and marks the document stale', async () => {
    let land!: () => void
    deleteDocumentMock.mockReturnValue(new Promise<void>((r) => (land = r)))
    const onDeleted = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    client.setQueryData(['document', 'doc-1'], doc)
    render(<Harness opts={{ onDeleted }} />, {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    })
    fireEvent.click(screen.getByTestId('item-delete'))
    const alert = await screen.findByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: 'Move to Trash' }))
    await waitFor(() => expect(deleteDocumentMock).toHaveBeenCalledWith('doc-1'))
    expect(onDeleted).not.toHaveBeenCalled()

    await act(async () => land())
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
    expect(client.getQueryState(['document', 'doc-1'])?.isInvalidated).toBe(true)
  })

  it('does not call onDeleted when the delete fails', async () => {
    deleteDocumentMock.mockRejectedValue({ response: { status: 500, data: { error: 'nope' } } })
    const onDeleted = vi.fn()
    mountHarness({ opts: { onDeleted } })
    fireEvent.click(screen.getByTestId('item-delete'))
    const alert = await screen.findByRole('alertdialog')
    fireEvent.click(within(alert).getByRole('button', { name: 'Move to Trash' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onDeleted).not.toHaveBeenCalled()
  })

  // `silent` keeps the client's own toasts (403, 423, 5xx) and the helper's no-content toast out,
  // so what the user sees is the one message below. The mock cannot show the interceptor, so the
  // option is what the test pins.
  it('downloads the latest version silently, and reports a failure once', async () => {
    downloadLatestMock.mockResolvedValue(true)
    mountHarness()
    fireEvent.click(screen.getByTestId('item-download'))
    await waitFor(() => expect(downloadLatestMock).toHaveBeenCalledWith('doc-1', { silent: true }))
    expect(toast.error).not.toHaveBeenCalled()

    downloadLatestMock.mockRejectedValue({ response: { data: { error: 'Storage is down' } } })
    fireEvent.click(screen.getByTestId('item-download'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('Storage is down')
    expect(downloadLatestMock).toHaveBeenLastCalledWith('doc-1', { silent: true })
  })

  it('says a document with no uploaded content has nothing to download, once', async () => {
    downloadLatestMock.mockResolvedValue(false)
    mountHarness()
    fireEvent.click(screen.getByTestId('item-download'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('This document has no uploaded content yet')
  })

  it('falls back to its own words when a download fails with no reason', async () => {
    downloadLatestMock.mockRejectedValue(new Error('network'))
    mountHarness()
    fireEvent.click(screen.getByTestId('item-download'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/download/i))
  })

  it('calls onOpen from Open', () => {
    const onOpen = vi.fn()
    mountHarness({ opts: { onOpen } })
    fireEvent.click(screen.getByTestId('item-open'))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  describe('with onCommand', () => {
    it.each(['rename', 'move', 'download', 'share', 'delete'] as const)('hands %s to the host and opens nothing of its own', async (cmd) => {
      const onCommand = vi.fn()
      mountHarness({ opts: { onCommand } })
      fireEvent.click(screen.getByTestId(`item-${cmd}`))
      expect(onCommand).toHaveBeenCalledWith(cmd)
      expect(onCommand).toHaveBeenCalledTimes(1)
      expect(downloadLatestMock).not.toHaveBeenCalled()
      await act(async () => {})
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('keeps its own dialog for the items a host has no command for', async () => {
      const onCommand = vi.fn()
      mountHarness({ opts: { onCommand } })
      fireEvent.click(screen.getByTestId('item-manage-access'))
      expect(await screen.findByTestId('manage-access-dialog')).toBeInTheDocument()
      expect(onCommand).not.toHaveBeenCalled()
    })
  })
})

// A dialog item waits for the menu to hand focus back (`afterMenuClose`): the hook does it, so a
// KebabMenu that renders the items as they are gets the same focus return as the menus here. The
// harness has a menu (named by its trigger, as Radix names one) that holds focus, and the items are
// clicked with `fireEvent`, which does not move focus, as selecting a menu item does not either.
describe('useDocumentActions: dialog items wait for the menu to close', () => {
  function MenuHarness({ opts }: { opts?: Parameters<typeof useDocumentActions>[1] }) {
    return (
      <>
        <button id="menu-trigger" type="button" data-testid="menu-trigger">more</button>
        <div role="menu" aria-labelledby="menu-trigger">
          <button type="button" role="menuitem" data-testid="menu-focus">inside</button>
        </div>
        <Harness opts={opts} />
      </>
    )
  }

  function focusInsideMenu() {
    screen.getByTestId('menu-focus').focus()
    expect(document.activeElement).toBe(screen.getByTestId('menu-focus'))
  }

  it('opens a dialog only once focus is back on the trigger', async () => {
    render(<MenuHarness />, { wrapper })
    focusInsideMenu()
    fireEvent.click(screen.getByTestId('item-rename'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => screen.getByTestId('menu-trigger').focus())
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('does not wait for an item that opens no dialog', () => {
    const onOpen = vi.fn()
    const own = vi.fn()
    render(
      <MenuHarness opts={{ onOpen, extraActions: [{ id: 'copy-link', label: 'Copy link', onSelect: own, opensDialog: false }] }} />,
      { wrapper },
    )
    focusInsideMenu()
    fireEvent.click(screen.getByTestId('item-open'))
    fireEvent.click(screen.getByTestId('item-copy-link'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(own).toHaveBeenCalledTimes(1)
  })

  it('waits for an extra by default, and runs it once', () => {
    const own = vi.fn()
    render(<MenuHarness opts={{ extraActions: [{ id: 'compare', label: 'Compare with…', onSelect: own }] }} />, { wrapper })
    focusInsideMenu()
    fireEvent.click(screen.getByTestId('item-compare'))
    expect(own).not.toHaveBeenCalled()
    act(() => screen.getByTestId('menu-trigger').focus())
    expect(own).toHaveBeenCalledTimes(1)
    act(() => screen.getByTestId('menu-focus').focus())
    act(() => screen.getByTestId('menu-trigger').focus())
    expect(own).toHaveBeenCalledTimes(1)
  })
})
