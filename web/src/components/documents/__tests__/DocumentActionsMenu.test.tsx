import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { DocumentActionsMenu } from '../DocumentActionsMenu'
import type { Document } from '@/types/api'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { toast } from 'sonner'
import i18n from 'i18next'
import arCommon from '../../../../public/locales/ar/common.json'

// Mock react-router so the embedded Link inside ShareDialog/other
// dialogs (none here, but defensive) doesn't blow up without a router.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...rest }: { children: ReactNode } & Record<string, unknown>) => (
    <a {...rest}>{children}</a>
  ),
  useNavigate: () => () => {},
  useParams: () => ({}),
  createFileRoute: () => ({ component: () => null }),
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() },
}))

// Mock the API surface the menu's actions call into. Each handler
// records that it was invoked so we can pin the wiring.
const updateDocumentMock = vi.fn()
const deleteDocumentMock = vi.fn()
const moveDocumentMock = vi.fn()
const getVersionsMock = vi.fn()
const getDownloadURLMock = vi.fn()

// Forward exactly as many positional args as the real function takes
// — react-query v5 passes a second context arg to mutationFn that the
// real api functions ignore. If the test mock greedy-spreads both,
// .toHaveBeenCalledWith fails on a sneaky-second arg.
vi.mock('@/api/documents', () => ({
  updateDocument: (id: string, body: unknown) => updateDocumentMock(id, body),
  deleteDocument: (id: string) => deleteDocumentMock(id),
  moveDocument: (id: string, folderId: string) => moveDocumentMock(id, folderId),
  getVersions: (id: string) => getVersionsMock(id),
  getDownloadURL: (docId: string, vid: string) => getDownloadURLMock(docId, vid),
}))

// Light replica of readErrorMessage so the wrapper's default onError
// surfaces backend envelopes (used by the 423 LEGAL_HOLD regression).
vi.mock('@/api/client', () => ({
  readErrorMessage: (err: unknown) => {
    const d = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data
    return d?.error ?? d?.message ?? null
  },
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

vi.mock('@/api/workspaces', () => ({
  getFolders: vi.fn(() => Promise.resolve([])),
}))

vi.mock('@/api/shareLinks', () => ({
  createShareLink: vi.fn(),
}))

vi.mock('@/api/ztShare', () => ({
  createZTShare: vi.fn(),
}))

// Stub the dialog so the menu test only asserts the open/close
// wiring; the dialog has its own focused test file.
vi.mock('../ManageAccessDialog', () => ({
  ManageAccessDialog: ({ open, resourceId, resourceType }: { open: boolean; resourceId: string; resourceType: string }) =>
    open
      ? <div data-testid="manage-access-dialog" data-rid={resourceId} data-rtype={resourceType}>stub</div>
      : null,
}))

const createTaskMock = vi.fn()
vi.mock('@/api/tasks', () => ({
  createTask: (input: unknown) => createTaskMock(input),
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

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  updateDocumentMock.mockReset()
  deleteDocumentMock.mockReset()
  moveDocumentMock.mockReset()
  getVersionsMock.mockReset()
  getDownloadURLMock.mockReset()
  createTaskMock.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('<DocumentActionsMenu>', () => {
  it('renders an accessible ⋯ trigger over the card surface', () => {
    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div data-testid="card-surface">Card body</div>
      </DocumentActionsMenu>,
    ))
    const trigger = screen.getByRole('button', { name: 'Document actions' })
    expect(trigger).toBeInTheDocument()
    expect(screen.getByTestId('card-surface')).toBeInTheDocument()
  })

  it('opens the dropdown and lists Rename / Move / Download / Share / Delete', async () => {
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    expect(await screen.findByTestId('document-action-rename')).toBeInTheDocument()
    expect(screen.getByTestId('document-action-move')).toBeInTheDocument()
    expect(screen.getByTestId('document-action-download')).toBeInTheDocument()
    expect(screen.getByTestId('document-action-share')).toBeInTheDocument()
    expect(screen.getByTestId('document-action-delete')).toBeInTheDocument()
  })

  it('clicking ⋯ does not propagate to the card surface', async () => {
    const user = userEvent.setup()
    const cardClick = vi.fn()
    render(wrap(
      <div onClick={cardClick}>
        <DocumentActionsMenu doc={doc}>
          <div data-testid="card-body">card body</div>
        </DocumentActionsMenu>
      </div>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    // The Radix trigger fires onClick on the button itself; the
    // parent listener must not be invoked because the menu calls
    // stopPropagation on the wrapper.
    expect(cardClick).not.toHaveBeenCalled()
  })

  it('Rename action opens the rename dialog with the current title pre-filled', async () => {
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-rename'))

    const input = await screen.findByTestId('rename-document-input') as HTMLInputElement
    expect(input.value).toBe('Quarterly report')
  })

  it('Rename submit fires updateDocument with the trimmed title', async () => {
    const user = userEvent.setup()
    updateDocumentMock.mockResolvedValue({ ...doc, title: 'Q1 Report' })

    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-rename'))

    const input = await screen.findByTestId('rename-document-input') as HTMLInputElement
    await user.clear(input)
    await user.type(input, '  Q1 Report  ')
    await user.click(screen.getByTestId('rename-document-submit'))

    await waitFor(() => {
      expect(updateDocumentMock).toHaveBeenCalledWith('doc-1', { title: 'Q1 Report' })
    })
  })

  it('Download action fetches the latest version and follows the signed URL', async () => {
    const user = userEvent.setup()
    getVersionsMock.mockResolvedValue([
      { id: 'v-1', version_number: 1 },
      { id: 'v-2', version_number: 2 },
    ])
    getDownloadURLMock.mockResolvedValue({ url: 'https://signed.example/blob', expires_at: '' })
    const anchorClick = vi.fn()
    // jsdom won't trigger navigations on anchor click; assert on the
    // synthetic anchor element instead.
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag)
      if (tag === 'a') el.click = anchorClick
      return el
    })

    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-download'))

    await waitFor(() => expect(getVersionsMock).toHaveBeenCalledWith('doc-1'))
    await waitFor(() => expect(getDownloadURLMock).toHaveBeenCalledWith('doc-1', 'v-2'))
    await waitFor(() => expect(anchorClick).toHaveBeenCalled())
  })

  it('Delete action opens the confirm dialog and fires deleteDocument on confirm', async () => {
    const user = userEvent.setup()
    deleteDocumentMock.mockResolvedValue(undefined)

    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-delete'))

    // The confirm dialog is portalled. Wait for the dropdown's
    // dismissable layer to fully tear down before clicking the
    // confirm — otherwise its outside-click handler can intercept
    // the synthetic click that should fire onConfirm.
    const alert = await screen.findByRole('alertdialog')
    expect(alert).toHaveTextContent('Quarterly report')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    const confirm = within(alert).getByRole('button', { name: 'Move to Trash' })
    expect(confirm).not.toBeDisabled()
    // Radix AlertDialogAction's onClick listens through React synthetic
    // events; userEvent's pointer pipeline triggers Radix's overlay
    // dismiss before the action's onClick can run in jsdom. fireEvent
    // dispatches a plain click that the AlertDialogAction sees.
    fireEvent.click(confirm)

    await waitFor(() => expect(deleteDocumentMock).toHaveBeenCalledWith('doc-1'))
  })

  it('a deleted document refreshes its workspace\'s folder cards and summary, and the trash, not just the lists', async () => {
    const user = userEvent.setup()
    deleteDocumentMock.mockResolvedValue(undefined)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    render(
      <QueryClientProvider client={client}>
        <DocumentActionsMenu doc={doc}>
          <div>card</div>
        </DocumentActionsMenu>
      </QueryClientProvider>,
    )
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-delete'))
    const alert = await screen.findByRole('alertdialog')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    fireEvent.click(within(alert).getByRole('button', { name: 'Move to Trash' }))

    await waitFor(() => expect(deleteDocumentMock).toHaveBeenCalledWith('doc-1'))
    const keys = () => invalidate.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey))
    await waitFor(() => expect(keys()).toContain(JSON.stringify(['folders', 'ws-1'])))
    for (const key of [['documents'], ['workspace', 'ws-1'], ['my-trash'], ['admin-trash']]) expect(keys()).toContain(JSON.stringify(key))
  })

  // Regression — the dropdown trigger must not bubble its click up
  // to the surrounding clickable card (in production the card is a
  // <Link>; here a div onClick stands in to assert propagation).
  it('opening the menu does not bubble click into the underlying card surface', async () => {
    const user = userEvent.setup()
    const surface = vi.fn()
    render(wrap(
      <div onClick={surface}>
        <DocumentActionsMenu doc={doc}>
          <div>card</div>
        </DocumentActionsMenu>
      </div>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    expect(surface).not.toHaveBeenCalled()
  })

  // AddToTaskDialog was replaced by the shared TaskCreateDialog
  // (2026-07-28 task-service design), so the document arrives as
  // document_ids[] rather than the retired linked_document_id.
  it('Add to task action opens the task dialog pre-linked to this document', async () => {
    const user = userEvent.setup()
    createTaskMock.mockResolvedValue({ id: 'task-1' })

    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-add-to-task'))

    const input = await screen.findByTestId('task-title') as HTMLInputElement
    expect(input.value).toBe('Follow up: Quarterly report')
    expect(screen.getByTestId('document-chip-doc-1')).toBeInTheDocument()
    await user.click(screen.getByTestId('task-create-submit'))

    await waitFor(() => expect(createTaskMock).toHaveBeenCalledTimes(1))
    expect(createTaskMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Follow up: Quarterly report',
      priority: 'normal',
      document_ids: ['doc-1'],
    }))
  })

  it('Copy item is enabled and opens the copy dialog', async () => {
    // Copy-to-folder shipped (MoveDocumentDialog mode="copy") — the old
    // "endpoint pending" stub toast is gone. Guard the real flow: the
    // item is NOT disabled and selecting it opens the copy dialog.
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))

    const copy = await screen.findByTestId('document-action-copy')
    expect(copy).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(copy)

    expect(await screen.findByText('Copy document')).toBeInTheDocument()
    expect(screen.getByTestId('copy-document-submit')).toBeInTheDocument()
  })

  it('Manage access item opens the ManageAccessDialog with this document as the target', async () => {
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))

    const item = await screen.findByTestId('document-action-manage-access')
    // The action item is live (not aria-disabled); clicking opens the dialog.
    expect(item).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(item)

    const dialog = await screen.findByTestId('manage-access-dialog')
    expect(dialog).toHaveAttribute('data-rid', 'doc-1')
    expect(dialog).toHaveAttribute('data-rtype', 'document')
  })

  // BUG-15 — the document-detail header used to hand-roll a four-item
  // menu (Share / Compare with… / Manage access / Create task) with no
  // rename, move, copy or delete, while the grid card offered all of
  // them. The detail page now renders THIS component in its inline
  // variant, so the two surfaces can only drift apart if these
  // assertions are changed.
  describe('inline variant (document-detail header)', () => {
    const CORE = ['rename', 'move', 'copy', 'share', 'protect-share', 'add-to-task', 'manage-access', 'delete']

    it('offers the same core actions as the card menu, with no card surface to wrap', async () => {
      const user = userEvent.setup()
      render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))

      await user.click(screen.getByRole('button', { name: 'Document actions' }))
      for (const key of CORE) {
        expect(await screen.findByTestId(`document-action-${key}`)).toBeInTheDocument()
      }
    })

    it('appends surface-specific extras and hides the actions the surface already owns', async () => {
      // The detail header keeps a labelled Download button beside the
      // menu, and Compare exists only there.
      const onCompare = vi.fn()
      const user = userEvent.setup()
      render(wrap(
        <DocumentActionsMenu
          doc={doc}
          variant="inline"
          hideActions={['download']}
          extraActions={[{ key: 'compare', label: 'Compare with…', icon: null, onSelect: onCompare }]}
        />,
      ))

      await user.click(screen.getByRole('button', { name: 'Document actions' }))
      expect(screen.queryByTestId('document-action-download')).not.toBeInTheDocument()

      await user.click(await screen.findByTestId('document-action-compare'))
      expect(onCompare).toHaveBeenCalledTimes(1)
    })

    it('opens the SAME rename dialog the card menu uses (no duplicated logic)', async () => {
      const user = userEvent.setup()
      render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))

      await user.click(screen.getByRole('button', { name: 'Document actions' }))
      await user.click(await screen.findByTestId('document-action-rename'))

      const input = await screen.findByTestId('rename-document-input') as HTMLInputElement
      expect(input.value).toBe('Quarterly report')
    })

    it('renders no context menu (there is no card surface to secondary-click)', () => {
      render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
      expect(screen.queryByTestId('document-context-menu')).not.toBeInTheDocument()
    })
  })

  it('disables Delete and Move for legal-hold documents but leaves Rename enabled', async () => {
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={{ ...doc, lifecycle_state: 'legal_hold' }}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))

    const deleteItem = await screen.findByTestId('document-action-delete')
    const moveItem = screen.getByTestId('document-action-move')
    const renameItem = screen.getByTestId('document-action-rename')

    // Backend IsLegalHoldBlocked blocks delete and move, but explicitly
    // allows update_title — so rename must stay enabled.
    expect(deleteItem).toHaveAttribute('aria-disabled', 'true')
    expect(moveItem).toHaveAttribute('aria-disabled', 'true')
    expect(renameItem).not.toHaveAttribute('aria-disabled', 'true')
  })

  // Regression — deletion of a document under legal hold returns
  // 423 Locked with a {error, code:"LEGAL_HOLD"} envelope. The
  // useDeleteDocument hook's onError reads the envelope and toasts the
  // actual reason — not a generic "Could not delete" — in the user's
  // language (B-M4: lib/refusals). The api/client.ts response
  // interceptor has no specific 423 branch, so this whole path runs
  // through the mutation's onError.
  it('Delete that fails with 423 LEGAL_HOLD says why in the toast', async () => {
    const { toast } = await import('sonner')
    const user = userEvent.setup()
    deleteDocumentMock.mockRejectedValue({
      response: {
        status: 423,
        data: { code: 'LEGAL_HOLD', error: 'document is under legal hold' },
      },
    })

    render(wrap(
      <DocumentActionsMenu doc={doc}>
        <div>card</div>
      </DocumentActionsMenu>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await user.click(await screen.findByTestId('document-action-delete'))

    const alert = await screen.findByRole('alertdialog')
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    const confirm = within(alert).getByRole('button', { name: 'Move to Trash' })
    fireEvent.click(confirm)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This document is under legal hold.'))
  })
})

// SP3 Task 6: the explorer's two new surfaces. `inline` is the small trigger of the command bar
// and the rows; `context` is the secondary-click menu of a row or a tile, with nothing of its own on
// screen.
describe('context variant (a row or tile of the explorer)', () => {
  const HOLD_STATES = ['legal_hold', 'LIFECYCLE_STATE_LEGAL_HOLD']

  type RowProps = Partial<Pick<React.ComponentProps<typeof DocumentActionsMenu>, 'doc' | 'onOpen' | 'extraActions' | 'hideActions'>>

  function mountRow(props: RowProps = {}) {
    return render(wrap(
      <table>
        <tbody>
          <DocumentActionsMenu doc={doc} variant="context" {...props}>
            <tr data-testid="row" tabIndex={0}><td>Quarterly report</td></tr>
          </DocumentActionsMenu>
        </tbody>
      </table>,
    ))
  }
  const openContextMenu = async () => {
    fireEvent.contextMenu(screen.getByTestId('row'))
    return screen.findByTestId('document-context-menu')
  }

  beforeEach(() => {
    vi.mocked(toast.message).mockClear()
    vi.mocked(toast.error).mockClear()
  })

  it('draws no trigger and no wrapper: the row is all there is', () => {
    const { container } = mountRow()
    expect(screen.queryByRole('button', { name: 'Document actions' })).not.toBeInTheDocument()
    expect(screen.queryByTestId(`document-actions-trigger-${doc.id}`)).not.toBeInTheDocument()
    // Inside the table, the only thing before the row's own cells is the tbody: no <div> between.
    expect(container.querySelector('tbody')?.firstElementChild).toBe(screen.getByTestId('row'))
    expect(screen.queryByTestId('document-context-menu')).not.toBeInTheDocument()
  })

  it('opens on secondary-click with the same items the card menu has', async () => {
    mountRow({ onOpen: vi.fn() })
    const menu = await openContextMenu()
    expect(menu).toBeVisible()
    for (const key of ['open', 'rename', 'move', 'copy', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access', 'delete']) {
      expect(screen.getByTestId(`document-context-action-${key}`)).toBeInTheDocument()
    }
  })

  it('leaves out the actions hideActions names', async () => {
    mountRow({ hideActions: ['rename'] })
    await openContextMenu()
    expect(screen.queryByTestId('document-context-action-rename')).not.toBeInTheDocument()
    expect(screen.getByTestId('document-context-action-move')).toBeInTheDocument()
  })

  it('renders the surface-specific extras beside the core items, and runs one after the menu has closed', async () => {
    const user = userEvent.setup()
    let menuWasOpen: boolean | undefined
    let focusWasOnRow: boolean | undefined
    const onSelect = vi.fn(() => {
      menuWasOpen = !!screen.queryByRole('menu')
      focusWasOnRow = document.activeElement === screen.getByTestId('row')
    })
    mountRow({ extraActions: [{ key: 'quick-look', label: 'Quick look', icon: null, onSelect }] })
    screen.getByTestId('row').focus()
    await openContextMenu()
    await user.click(screen.getByTestId('document-context-action-quick-look'))
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1))
    // By the time it runs, the menu is gone and focus is back on the row.
    expect(menuWasOpen).toBe(false)
    expect(focusWasOnRow).toBe(true)
  })

  it('Rename opens the rename dialog on the current title', async () => {
    const user = userEvent.setup()
    mountRow()
    await openContextMenu()
    await user.click(screen.getByTestId('document-context-action-rename'))
    const input = await screen.findByTestId('rename-document-input') as HTMLInputElement
    expect(input.value).toBe('Quarterly report')
  })

  // PF-9: a dialog opened from a context-menu item records, as the element to give focus back
  // to, whatever has focus when it opens. Opened before the menu has handed focus back to the
  // row, that is the vanishing menu item, and closing the dialog drops focus on <body>.
  it('context item -> dialog -> Esc: focus is back on the row', async () => {
    const user = userEvent.setup()
    mountRow()
    const row = screen.getByTestId('row')
    row.focus()
    await openContextMenu()
    await user.click(screen.getByTestId('document-context-action-rename'))
    await screen.findByTestId('rename-document-input')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(row).toHaveFocus()
  })

  it('and so does a confirm dialog (Delete -> Esc)', async () => {
    const user = userEvent.setup()
    mountRow()
    const row = screen.getByTestId('row')
    row.focus()
    await openContextMenu()
    await user.click(screen.getByTestId('document-context-action-delete'))
    await screen.findByRole('alertdialog')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(row).toHaveFocus()
  })

  it('the dropdown does the same for the kebab: item -> dialog -> Esc returns to the trigger', async () => {
    const user = userEvent.setup()
    render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    const trigger = screen.getByRole('button', { name: 'Document actions' })
    await user.click(trigger)
    await user.click(await screen.findByTestId('document-action-rename'))
    await screen.findByTestId('rename-document-input')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  const HOLD_CASES = HOLD_STATES.flatMap((state) => [
    [state, 'move', 'Document is under legal hold — move is not permitted'],
    [state, 'copy', 'Document is under legal hold — copy is not permitted'],
    [state, 'delete', 'Document is under legal hold — delete is not permitted'],
  ])

  it.each(HOLD_CASES)('under legal hold (%s): %s says why and opens nothing', async (state, key, hint) => {
    const user = userEvent.setup()
    mountRow({ doc: { ...doc, lifecycle_state: state } })
    await openContextMenu()

    const item = screen.getByTestId(`document-context-action-${key}`)
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.click(item)

    expect(toast.message).toHaveBeenCalledWith(hint)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each(HOLD_STATES)('under legal hold (%s): Rename stays allowed', async (state) => {
    const user = userEvent.setup()
    mountRow({ doc: { ...doc, lifecycle_state: state } })
    await openContextMenu()
    const rename = screen.getByTestId('document-context-action-rename')
    expect(rename).not.toHaveAttribute('aria-disabled', 'true')
    await user.click(rename)
    expect(await screen.findByTestId('rename-document-input')).toBeInTheDocument()
    expect(toast.message).not.toHaveBeenCalled()
  })

  it('a document that is not on hold is not blocked, in either wire shape', async () => {
    for (const state of ['active', 'LIFECYCLE_STATE_ACTIVE']) {
      const view = mountRow({ doc: { ...doc, lifecycle_state: state } })
      await openContextMenu()
      expect(screen.getByTestId('document-context-action-move')).not.toHaveAttribute('aria-disabled', 'true')
      view.unmount()
    }
  })

  it('has no separator at the edges when the actions beside them are hidden', async () => {
    mountRow({ onOpen: vi.fn(), hideActions: ['open', 'delete'] })
    const menu = await openContextMenu()
    const children = Array.from(menu.children)
    expect(children[0]).toHaveAttribute('role', 'menuitem')
    expect(children[children.length - 1]).toHaveAttribute('role', 'menuitem')
    expect(children.some((c) => c.getAttribute('role') === 'separator')).toBe(false)
  })

  it('collapses the two separators that meet when every action between them is hidden', async () => {
    // Open's own rule and the rule before Delete would sit side by side: one is enough.
    mountRow({
      onOpen: vi.fn(),
      hideActions: ['rename', 'move', 'copy', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access'],
    })
    const menu = await openContextMenu()
    expect(Array.from(menu.children).map((c) => c.getAttribute('data-testid') ?? c.getAttribute('role'))).toEqual([
      'document-context-action-open',
      'separator',
      'document-context-action-delete',
    ])
  })

  it('runs an extra that opens no dialog at once, without waiting for the menu to hand focus back', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    mountRow({ extraActions: [{ key: 'copy-link', label: 'Copy link', icon: null, onSelect, opensDialog: false }] })
    await openContextMenu()
    await user.click(screen.getByTestId('document-context-action-copy-link'))
    // No waitFor: afterMenuClose would run it a tick later, so this fails if the extra is deferred.
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('keeps the separator before Delete when Delete is there', async () => {
    mountRow()
    const menu = await openContextMenu()
    const children = Array.from(menu.children)
    expect(children[children.length - 1]).toHaveAttribute('data-testid', 'document-context-action-delete')
    expect(children[children.length - 2]).toHaveAttribute('role', 'separator')
  })

  it('is just the child when every action is hidden', () => {
    mountRow({
      hideActions: ['rename', 'move', 'copy', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access', 'delete'],
    })
    fireEvent.contextMenu(screen.getByTestId('row'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByTestId('row')).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations with the menu open, in %s', async (mode) => {
    render(inMode(wrap(
      <table>
        <tbody>
          <DocumentActionsMenu doc={doc} variant="context" onOpen={() => {}}>
            <tr data-testid="row" tabIndex={0}><td>Quarterly report</td></tr>
          </DocumentActionsMenu>
        </tbody>
      </table>,
    ), mode))
    await openContextMenu()
    // The menu is portalled out of the harness container: scan the whole body.
    await expectNoAxeViolations(document.body)
  })
})

describe('inline variant: the small trigger of the command bar and the rows', () => {
  it('is the horizontal ellipsis of the KebabMenu, 32x32 (the card keeps the vertical one)', () => {
    const inline = render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    const trigger = screen.getByRole('button', { name: 'Document actions' })
    expect(trigger.querySelector('svg')).toHaveClass('lucide-more-horizontal')
    expect(trigger.querySelector('svg')).not.toHaveClass('lucide-more-vertical')
    expect(trigger).toHaveClass('h-8', 'w-8') // size="icon-sm"
    expect(trigger).toHaveAttribute('data-testid', 'document-actions-trigger-doc-1')
    inline.unmount()

    render(wrap(<DocumentActionsMenu doc={doc}><div>card</div></DocumentActionsMenu>))
    const card = screen.getByRole('button', { name: 'Document actions' })
    expect(card.querySelector('svg')).toHaveClass('lucide-more-vertical')
  })

  it('hides the icon from the accessibility tree: the button is named, the glyph is not', () => {
    render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    expect(screen.getByRole('button', { name: 'Document actions' }).querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('does not let a click on the trigger reach the row it sits in', async () => {
    const user = userEvent.setup()
    const rowClick = vi.fn()
    render(wrap(
      <div onClick={rowClick}>
        <DocumentActionsMenu doc={doc} variant="inline" />
      </div>,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    expect(rowClick).not.toHaveBeenCalled()
  })

  it('under legal hold (wire enum), Move says why and opens nothing', async () => {
    const user = userEvent.setup()
    render(wrap(<DocumentActionsMenu doc={{ ...doc, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }} variant="inline" />))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    vi.mocked(toast.message).mockClear()
    await user.click(await screen.findByTestId('document-action-move'))
    expect(toast.message).toHaveBeenCalledWith('Document is under legal hold — move is not permitted')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('has no separator at the edges when the actions beside them are hidden', async () => {
    const user = userEvent.setup()
    // The command bar's "more" for one file: the actions it shows itself are hidden, so Delete's
    // separator (and, with Open hidden, Open's) must not be left at the edge.
    render(wrap(
      <DocumentActionsMenu
        doc={doc}
        variant="inline"
        onOpen={() => {}}
        hideActions={['open', 'rename', 'move', 'download', 'share', 'delete']}
        extraActions={[{ key: 'quick-look', label: 'Quick look', icon: null, onSelect: () => {} }]}
      />,
    ))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    const menu = await screen.findByTestId('document-actions-menu')
    const children = Array.from(menu.children)
    expect(children.map((c) => c.getAttribute('data-testid'))).toEqual([
      'document-action-copy',
      'document-action-protect-share',
      'document-action-add-to-task',
      'document-action-manage-access',
      'document-action-quick-look',
    ])
  })

  it('renders nothing at all when no action is left', () => {
    const { container } = render(wrap(
      <DocumentActionsMenu
        doc={doc}
        variant="inline"
        hideActions={['rename', 'move', 'copy', 'download', 'share', 'protect-share', 'add-to-task', 'manage-access', 'delete']}
      />,
    ))
    expect(screen.queryByRole('button', { name: 'Document actions' })).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it.each(AXE_MODES)('has no axe violations with the menu open, in %s', async (mode) => {
    const user = userEvent.setup()
    render(inMode(wrap(<DocumentActionsMenu doc={doc} variant="inline" onOpen={() => {}} />), mode))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await screen.findByTestId('document-actions-menu')
    await expectNoAxeViolations(document.body)
  })
})

describe('card variant: unchanged', () => {
  it.each(AXE_MODES)('has no axe violations with the menu open, in %s', async (mode) => {
    const user = userEvent.setup()
    render(inMode(wrap(<DocumentActionsMenu doc={doc} onOpen={() => {}}><div>card</div></DocumentActionsMenu>), mode))
    await user.click(screen.getByRole('button', { name: 'Document actions' }))
    await screen.findByTestId('document-actions-menu')
    await expectNoAxeViolations(document.body)
  })

  it('still has both the ⋯ trigger and the secondary-click menu', async () => {
    render(wrap(<DocumentActionsMenu doc={doc}><div data-testid="card-surface">card</div></DocumentActionsMenu>))
    expect(screen.getByRole('button', { name: 'Document actions' })).toBeInTheDocument()
    fireEvent.contextMenu(screen.getByTestId('card-surface'))
    expect(await screen.findByTestId('document-context-menu')).toBeInTheDocument()
  })
})


// SP3 Task 21 part A: the labels, the trigger name, the legal-hold reasons and the delete confirmation
// all come from the catalogue, so an Arabic user sees an Arabic menu.
describe('under Arabic', () => {
  const MENU_AR = [
    'فتح', 'إعادة تسمية', 'نقل إلى مجلد…', 'نسخ إلى مجلد…', 'تنزيل', 'مشاركة…',
    'حماية ومشاركة…', 'إضافة إلى مهمة…', 'إدارة الوصول…', 'حذف',
  ]

  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
  })
  afterEach(async () => {
    await act(async () => { await i18n.changeLanguage('en') })
  })

  const menuNames = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent)

  it('names the trigger and every item of the dropdown in Arabic', async () => {
    const user = userEvent.setup()
    render(wrap(<DocumentActionsMenu doc={doc} onOpen={() => {}}><div>card</div></DocumentActionsMenu>))
    await user.click(screen.getByRole('button', { name: 'إجراءات المستند' }))
    expect(menuNames(await screen.findByTestId('document-actions-menu'))).toEqual(MENU_AR)
    expect(screen.queryByRole('button', { name: 'Document actions' })).not.toBeInTheDocument()
  })

  it('and the secondary-click menu, and the inline trigger', async () => {
    const user = userEvent.setup()
    render(wrap(
      <DocumentActionsMenu doc={doc} onOpen={() => {}}>
        <div data-testid="card-surface">card</div>
      </DocumentActionsMenu>,
    ))
    fireEvent.contextMenu(screen.getByTestId('card-surface'))
    expect(menuNames(await screen.findByTestId('document-context-menu'))).toEqual(MENU_AR)
    await user.keyboard('{Escape}')

    render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    expect(screen.getAllByRole('button', { name: 'إجراءات المستند' })).toHaveLength(2)
  })

  it('says in Arabic why a document under legal hold cannot be moved, copied or deleted', async () => {
    const user = userEvent.setup()
    render(wrap(<DocumentActionsMenu doc={{ ...doc, lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD' }} variant="inline" />))
    await user.click(screen.getByRole('button', { name: 'إجراءات المستند' }))
    const expected: Array<[string, string]> = [
      ['document-action-move', 'المستند خاضع للحجز القانوني — النقل غير مسموح'],
      ['document-action-copy', 'المستند خاضع للحجز القانوني — النسخ غير مسموح'],
      ['document-action-delete', 'المستند خاضع للحجز القانوني — الحذف غير مسموح'],
    ]
    for (const [id, hint] of expected) {
      if (!screen.queryByTestId(id)) await user.click(screen.getByRole('button', { name: 'إجراءات المستند' }))
      vi.mocked(toast.message).mockClear()
      await user.click(await screen.findByTestId(id))
      expect(toast.message).toHaveBeenCalledWith(hint)
    }
  })

  it('asks "move to Trash" in Arabic, with the title isolated in the sentence', async () => {
    const user = userEvent.setup()
    render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    await user.click(screen.getByRole('button', { name: 'إجراءات المستند' }))
    await user.click(await screen.findByTestId('document-action-delete'))

    const alert = await screen.findByRole('alertdialog')
    expect(within(alert).getByText('نقل إلى المهملات؟')).toBeInTheDocument()
    expect(alert).toHaveTextContent('سيُنقل «\u2068Quarterly report\u2069» إلى المهملات. يمكنك استعادته من هناك.')
    expect(within(alert).getByRole('button', { name: 'نقل إلى المهملات' })).toBeInTheDocument()
  })

  it('reports a download that fails for no stated reason in Arabic', async () => {
    const user = userEvent.setup()
    getVersionsMock.mockRejectedValue(new Error('network'))
    render(wrap(<DocumentActionsMenu doc={doc} variant="inline" />))
    await user.click(screen.getByRole('button', { name: 'إجراءات المستند' }))
    vi.mocked(toast.error).mockClear()
    await user.click(await screen.findByTestId('document-action-download'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('تعذّر تنزيل المستند'))
  })
})
