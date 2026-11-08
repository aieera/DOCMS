// The Trash page: header, filter, summary, the selectable table and its states, for
// a member and for an administrator. The route renders through its own `component`
// with the data layer mocked at the module boundary; the router `Link` is a plain
// anchor.
//
// Member: lists, restores through the per-user route, removes through the per-user
// route and never purges, never says "permanent", the empty copy, the repeat cursor.
// The load-bearing contract of the member surface is its SECOND action:
// "Remove from my trash" destroys nothing and an administrator can still
// recover the item. If it ever reached an admin route, or told the user the
// file is gone for good, a member would either destroy recoverable content or
// stop asking for a recovery that would have worked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'

import arCommon from '../../../public/locales/ar/common.json'
import type { TrashedFolder, TrashEntry } from '@/api/trash'
import { isolate } from '@/lib/bidi'
import { useAuthStore } from '@/store/authStore'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { renderWithProviders } from '@/test/renderWithProviders'

let routeSearch: Record<string, unknown> = {}
const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: { children?: React.ReactNode; to?: string; params?: Record<string, string> } & Record<string, unknown>) => (
    <a href={(to ?? '').replace('$workspaceId', params?.workspaceId ?? '')} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  // The route file registers itself on import; hand back its options so the
  // test can render `component` without the generated route tree.
  createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => routeSearch }),
}))

vi.mock('@/api/trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/trash')>()),
  listMyTrash: vi.fn(),
  restoreMyTrash: vi.fn(),
  clearFromMyTrash: vi.fn(),
  purgeFromTrash: vi.fn(),
  restoreFromTrash: vi.fn(),
  purgeFolderFromTrash: vi.fn(),
  restoreFolderFromTrash: vi.fn(),
  emptyTrash: vi.fn(),
  listTrash: vi.fn(),
  listTrashedFolders: vi.fn(),
  listEmptyFolders: vi.fn(),
  cleanupEmptyFolders: vi.fn(),
}))
vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getWorkspaces: vi.fn(),
  getWorkspace: vi.fn(),
  getFolder: vi.fn(),
}))
vi.mock('@/lib/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn() }) }))

import {
  cleanupEmptyFolders,
  clearFromMyTrash,
  emptyTrash,
  listEmptyFolders,
  listMyTrash,
  listTrash,
  listTrashedFolders,
  purgeFolderFromTrash,
  purgeFromTrash,
  restoreFolderFromTrash,
  restoreFromTrash,
  restoreMyTrash,
} from '@/api/trash'
import { getFolder, getWorkspace, getWorkspaces } from '@/api/workspaces'
import { notify } from '@/lib/notify'
import { Route } from '../_authenticated/trash'

const Page = (Route as unknown as { component: () => React.ReactNode }).component

const listMock = vi.mocked(listMyTrash)

const ENTRY: TrashEntry = {
  id: 'doc-1',
  title: 'Q3-forecast.xlsx',
  workspace_id: 'ws-1',
  folder_id: 'fo-1',
  mime_type: 'application/vnd.ms-excel',
  total_size_bytes: 2048,
  lifecycle_state: 'draft',
  deleted_at: '2026-08-03T10:00:00Z',
  deleted_by_name: 'Maya Member',
}
const ENTRY_2: TrashEntry = {
  ...ENTRY,
  id: 'doc-2',
  title: 'Board-minutes.docx',
  folder_id: undefined,
  mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  deleted_at: '2026-08-02T10:00:00Z',
}
const ENTRY_3: TrashEntry = {
  ...ENTRY,
  id: 'doc-3',
  title: 'Budget.xlsx',
  workspace_id: 'ws-2',
  folder_id: undefined,
  deleted_at: '2026-08-01T10:00:00Z',
}
const ALL = [ENTRY, ENTRY_2, ENTRY_3]

const asMember = () =>
  useAuthStore.setState({
    user: { id: 'u-me', email: 'me@example.com', display_name: 'Maya Member', role: 'member', tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })

beforeEach(() => {
  routeSearch = {}
  navigate.mockReset()
  asMember()
  listMock.mockReset().mockResolvedValue({ items: ALL, next_page_token: '' })
  vi.mocked(restoreMyTrash).mockReset().mockResolvedValue(undefined)
  vi.mocked(clearFromMyTrash).mockReset().mockResolvedValue(undefined)
  vi.mocked(purgeFromTrash).mockReset()
  vi.mocked(restoreFromTrash).mockReset()
  vi.mocked(purgeFolderFromTrash).mockReset()
  vi.mocked(emptyTrash).mockReset()
  vi.mocked(listTrash).mockReset().mockResolvedValue({ items: [] })
  vi.mocked(listTrashedFolders).mockReset().mockResolvedValue([])
  vi.mocked(listEmptyFolders).mockReset().mockResolvedValue({ count: 0, truncated: false } as never)
  vi.mocked(getWorkspaces)
    .mockReset()
    .mockResolvedValue([
      { id: 'ws-1', name: 'Legal' },
      { id: 'ws-2', name: 'Finance' },
    ] as never)
  vi.mocked(getWorkspace).mockReset().mockImplementation(async (id: string) => ({ id, name: id === 'ws-2' ? 'Finance' : 'Legal' }) as never)
  vi.mocked(getFolder).mockReset().mockResolvedValue({ id: 'fo-1', name: 'Contracts' } as never)
  vi.mocked(notify.success).mockReset()
  vi.mocked(notify.error).mockReset()
  vi.mocked(notify.warning).mockReset()
})

const SILENT = { suppressErrorToast: true }
// A count with a "+" is one LTR unit (lib/bidi isolateCount).
const more = (n: string) => `\u2066${n}+\u2069`
const rowOf = (id: string) => screen.getByTestId(`my-trash-row-${id}`)
const selectRow = async (user: ReturnType<typeof userEvent.setup>, title: string) =>
  user.click(screen.getByRole('checkbox', { name: `Select ${isolate(title)}` }))

async function renderPage() {
  const utils = renderWithProviders(<Page />)
  await screen.findByTestId('my-trash-row-doc-1')
  return utils
}

describe('Trash page (member): the list', () => {
  it('lists the items this user deleted, newest first, with where each came from', async () => {
    await renderPage()
    const rows = screen.getAllByTestId(/^my-trash-row-/)
    expect(rows.map((r) => r.dataset.testid)).toEqual(['my-trash-row-doc-1', 'my-trash-row-doc-2', 'my-trash-row-doc-3'])
    expect(within(rowOf('doc-1')).getByText('Q3-forecast.xlsx')).toBeInTheDocument()
    await waitFor(() => expect(rowOf('doc-1').textContent).toContain('From Legal › Contracts'))
    expect(within(rowOf('doc-1')).getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/workspaces/ws-1')
    expect(within(rowOf('doc-3')).getByRole('link', { name: 'Finance' })).toHaveAttribute('href', '/workspaces/ws-2')
  })

  it('has one h1 and the member lead, and no admin controls', async () => {
    await renderPage()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Trash')
    expect(screen.getByText('Items you deleted — restore them or clear them from this list')).toBeInTheDocument()
    expect(screen.queryByTestId('empty-trash')).toBeNull()
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
    // The admin lists are never asked for.
    expect(listTrash).not.toHaveBeenCalled()
    expect(listTrashedFolders).not.toHaveBeenCalled()
  })

  it('summarises the loaded items', async () => {
    await renderPage()
    expect(screen.getByTestId('result-summary')).toHaveTextContent('3 items')
  })

  it('says N+ items while there is another page', async () => {
    listMock.mockResolvedValue({ items: ALL, next_page_token: 'tok-2' })
    await renderPage()
    expect(screen.getByTestId('result-summary')).toHaveTextContent(`${more('3')} items`)
  })

  it('stops paging when the cursor repeats', async () => {
    // Same guard as the document browser: a server echoing its token must
    // not turn "Load more" into an unbounded fetch loop.
    const user = userEvent.setup()
    listMock.mockReset().mockImplementation(async (token?: string) =>
      token ? { items: [ENTRY_2], next_page_token: 'tok-2' } : { items: [ENTRY], next_page_token: 'tok-2' },
    )
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByTestId('my-trash-row-doc-2')

    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    expect(listMock).toHaveBeenCalledTimes(2)
  })

  it('shows skeleton rows, busy, while the list loads', async () => {
    listMock.mockReset().mockReturnValue(new Promise(() => {}))
    renderWithProviders(<Page />)
    expect(await screen.findByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Trash is empty')).toBeNull()
  })

  it('shows an error with Retry when the list cannot be loaded, and recovers', async () => {
    const user = userEvent.setup()
    listMock.mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ items: [ENTRY], next_page_token: '' })
    renderWithProviders(<Page />)

    expect(await screen.findByText("Couldn't load the trash")).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('my-trash-row-doc-1')).toBeInTheDocument()
  })
})

describe('Trash page (member): nothing deleted', () => {
  it('says "Trash is empty" with its explanation, replacing toolbar and table', async () => {
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    expect(screen.getByText('Anything you delete shows up here, in case you need it back.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByTestId('result-summary')).toBeNull()
  })
})

describe('Trash page (member): filter', () => {
  it('filters by name (trimmed, case-insensitive) and keeps the summary honest', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), '  FORECAST ')

    expect(screen.getByTestId('my-trash-row-doc-1')).toBeInTheDocument()
    expect(screen.queryByTestId('my-trash-row-doc-2')).toBeNull()
    expect(screen.queryByTestId('my-trash-row-doc-3')).toBeNull()
    expect(screen.getByTestId('result-summary')).toHaveTextContent('1 item')
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveAttribute('placeholder', 'Filter by name…')
  })

  it('the summary’s Clear filters brings every row back', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'forecast')

    await user.click(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' }))
    expect(screen.getAllByTestId(/^my-trash-row-/)).toHaveLength(3)
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveValue('')
  })

  it('says nothing matches, with an outline Clear filters that empties the query and returns to the search', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'zzz')

    expect(screen.getByText('Nothing in the trash matches these filters.')).toBeInTheDocument()
    expect(screen.queryByText('Trash is empty')).toBeNull()
    const table = screen.getByRole('table')
    const clear = within(table).getByRole('button', { name: 'Clear filters' })
    await user.click(clear)

    expect(screen.getAllByTestId(/^my-trash-row-/)).toHaveLength(3)
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveValue('')
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveFocus()
  })
})

describe('Trash page (member): toolbar', () => {
  it('gives the filter field the spec basis (240px) and caps it at 320px from the shell breakpoint up', async () => {
    await renderPage()
    const field = screen.getByTestId('search-input')
    expect(field).toHaveClass('flex-[1_1_240px]')
    expect(field).toHaveClass('shell:max-w-[320px]')
  })
})

describe('Trash page (member): ?workspace= scope', () => {
  it('says nothing matches, with a way back, when the workspace has nothing in the trash (not "Trash is empty")', async () => {
    routeSearch = { workspace: 'ws-9' }
    renderWithProviders(<Page />)

    expect(await screen.findByText('Nothing in the trash matches these filters.')).toBeInTheDocument()
    expect(screen.queryByText('Trash is empty')).toBeNull()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    const table = screen.getByRole('table')
    const back = within(table).getByRole('link', { name: 'Show all trash' })
    expect(back).toHaveAttribute('href', '/trash')
    // The query is empty, so there is no "Clear filters" to press.
    expect(within(table).queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })


  it('shows the scope line with its way back, and only that workspace’s rows', async () => {
    routeSearch = { workspace: 'ws-2' }
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-3')

    expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull()
    expect(screen.queryByTestId('my-trash-row-doc-2')).toBeNull()
    expect(await screen.findByText('Finance', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText(/Showing items deleted from/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Show all trash' })).toHaveAttribute('href', '/trash')
    expect(screen.queryByText('Items you deleted — restore them or clear them from this list')).toBeNull()
  })
})

describe('Trash page (member): Restore', () => {
  it('restores through the per-user route, never the admin route', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(within(rowOf('doc-1')).getByTestId('trash-restore-doc-1'))

    await waitFor(() => expect(restoreMyTrash).toHaveBeenCalledWith('doc-1', SILENT))
    expect(restoreFromTrash).not.toHaveBeenCalled()
    await waitFor(() => expect(notify.success).toHaveBeenCalledTimes(1))
    const [message, opts] = vi.mocked(notify.success).mock.calls[0]
    expect(message).toContain('Q3-forecast.xlsx')
    expect(opts).toEqual({ action: { label: 'Open', onClick: expect.any(Function) } })
  })

  it('refetches, so a restored row leaves the list', async () => {
    const user = userEvent.setup()
    await renderPage()
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await user.click(within(rowOf('doc-1')).getByTestId('trash-restore-doc-1'))
    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    expect(screen.getByTestId('result-summary')).toHaveTextContent('2 items')
  })
})

describe('Trash page (member): Remove from my trash', () => {
  it('confirms, calls the per-user route and NEVER an admin route', async () => {
    const user = userEvent.setup()
    await renderPage()

    await user.click(within(rowOf('doc-1')).getByRole('button', { name: `Remove ${isolate('Q3-forecast.xlsx')} from my trash` }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Remove from your trash?' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(clearFromMyTrash).toHaveBeenCalledWith('doc-1', SILENT))
    expect(clearFromMyTrash).toHaveBeenCalledTimes(1)
    // The member surface must have no path to destroy bytes.
    expect(purgeFromTrash).not.toHaveBeenCalled()
    expect(purgeFolderFromTrash).not.toHaveBeenCalled()
    expect(emptyTrash).not.toHaveBeenCalled()
    expect(restoreFromTrash).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('opens on Cancel, and Cancel changes nothing', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    const dialog = await screen.findByRole('alertdialog')

    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(clearFromMyTrash).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    // Focus is back on the button that opened it.
    expect(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i })).toHaveFocus()
  })

  it('says an administrator can still recover it, and never "permanent", "forever" or "cannot be undone"', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    const dialog = await screen.findByRole('alertdialog')

    const copy = dialog.textContent ?? ''
    expect(copy).toMatch(/administrator can still recover/i)
    expect(copy).not.toMatch(/permanent|cannot be undone|forever/i)
    expect(copy).toContain('Q3-forecast.xlsx')
  })

  it('removing one row with its own button leaves the selection of other rows alone', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Board-minutes.docx')
    await selectRow(user, 'Budget.xlsx')
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(clearFromMyTrash).toHaveBeenCalledTimes(1))
    expect(clearFromMyTrash).toHaveBeenCalledWith('doc-1', SILENT)
    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('2 selected')
  })

  it('removes the selection with one honest dialog, and only the selected rows', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Budget.xlsx')

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Remove from my trash' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Remove the selected items from your trash?' })).toBeInTheDocument()
    const copy = dialog.textContent ?? ''
    expect(copy).toContain('They are not erased: an administrator can still recover them.')
    expect(copy).not.toMatch(/permanent|cannot be undone|forever/i)

    // The server no longer lists the two rows once they are removed.
    listMock.mockResolvedValue({ items: [ENTRY_2], next_page_token: '' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(clearFromMyTrash).toHaveBeenCalledTimes(2))
    expect(vi.mocked(clearFromMyTrash).mock.calls.map((c) => c[0]).sort()).toEqual(['doc-1', 'doc-3'])
    expect(purgeFromTrash).not.toHaveBeenCalled()
    // The batch is over: the rows are gone, so is the selection, and the bar with it.
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull()
    expect(screen.queryByTestId('my-trash-row-doc-3')).toBeNull()
    expect(screen.getByTestId('my-trash-row-doc-2')).toBeInTheDocument()
  })
})

describe('Trash page (member): selection', () => {
  it('swaps the toolbar for "2 selected" with Clear, Restore and Remove from my trash', async () => {
    const user = userEvent.setup()
    await renderPage()
    expect(screen.queryByTestId('selection-bar')).toBeNull()

    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Board-minutes.docx')

    const bar = screen.getByTestId('selection-bar')
    expect(bar).toHaveAccessibleName('2 selected')
    expect(within(bar).getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Restore' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Remove from my trash' })).toBeInTheDocument()
    // The search field and the summary give way to the bar.
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByTestId('result-summary')).toBeNull()
    // A member has no Delete forever.
    expect(within(bar).queryByRole('button', { name: /forever|delete/i })).toBeNull()
  })

  it('Clear empties the selection and returns focus to the select-all checkbox', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Clear' }))

    expect(screen.queryByTestId('selection-bar')).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus()
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toBeInTheDocument()
  })

  it('select-all selects every rendered row', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('3 selected')
  })

  it('prunes the selection to the rows still shown when a refetch drops one (a bulk action never reaches a hidden row)', async () => {
    const user = userEvent.setup()
    const { client } = await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Board-minutes.docx')
    expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('2 selected')

    // Somebody else (an admin) restores one of the two meanwhile.
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-trash'] })
    })

    await waitFor(() => expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('1 selected'))

    // And the action that follows reaches the remaining selected row only.
    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(restoreMyTrash).toHaveBeenCalledTimes(1))
    expect(restoreMyTrash).toHaveBeenCalledWith('doc-2', SILENT)
  })

  it('prunes the selection when the ?workspace= scope narrows the rows', async () => {
    const user = userEvent.setup()
    const { client, rerender } = await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Budget.xlsx')
    expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('2 selected')

    routeSearch = { workspace: 'ws-2' }
    rerender(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('1 selected'))
    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(restoreMyTrash).toHaveBeenCalledTimes(1))
    expect(restoreMyTrash).toHaveBeenCalledWith('doc-3', SILENT)
  })

  it('does not select a row again after the rows that hid it come back', async () => {
    const user = userEvent.setup()
    const { client } = await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')

    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-trash'] })
    })
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())

    listMock.mockResolvedValue({ items: ALL, next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-trash'] })
    })
    await screen.findByTestId('my-trash-row-doc-1')
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Q3-forecast.xlsx')}` })).not.toBeChecked()
  })

  it('bulk Restore calls restoreMyTrash for each selected row only', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Board-minutes.docx')

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(restoreMyTrash).toHaveBeenCalledTimes(2))
    expect(vi.mocked(restoreMyTrash).mock.calls.map((c) => c[0]).sort()).toEqual(['doc-1', 'doc-2'])
    expect(restoreFromTrash).not.toHaveBeenCalled()
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Restored items: 2'))
  })

  it('keeps a row selected when its Restore failed, so it can be retried', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Board-minutes.docx')
    vi.mocked(restoreMyTrash).mockImplementation(async (id: string) => {
      if (id === 'doc-2') throw new Error('boom')
    })
    // doc-1 went back; doc-2 is still in the trash.
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(notify.warning).toHaveBeenCalledWith('Restored 1 of 2; 1 failed.'))
    await waitFor(() => expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('1 selected'))
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Board-minutes.docx')}` })).toBeChecked()
  })

  it('puts focus back on the select-all checkbox when a bulk Restore ends and the bar disappears', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus())
  })
})

describe('Trash page (member): a confirm only reaches rows still shown', () => {
  it('drops a row that left the list while the dialog was open (a bulk action never reaches a hidden row)', async () => {
    const user = userEvent.setup()
    const { client } = await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    await selectRow(user, 'Board-minutes.docx')
    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Remove from my trash' }))
    const dialog = await screen.findByRole('alertdialog')

    // Somebody else (an admin) restores one of the two while the dialog is open.
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-trash'] })
    })
    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(clearFromMyTrash).toHaveBeenCalledTimes(1))
    expect(clearFromMyTrash).toHaveBeenCalledWith('doc-2', SILENT)
  })

  it('closes without a call when every row it was opened for has left the list', async () => {
    const user = userEvent.setup()
    const { client } = await renderPage()
    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    const dialog = await screen.findByRole('alertdialog')

    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['my-trash'] })
    })
    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(clearFromMyTrash).not.toHaveBeenCalled()
  })
})

describe('Trash page (member): only the row whose call runs waits', () => {
  it('marks the buttons of the row being restored aria-disabled and leaves the others usable', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(restoreMyTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderPage()

    await user.click(within(rowOf('doc-1')).getByTestId('trash-restore-doc-1'))

    await waitFor(() =>
      expect(within(rowOf('doc-1')).getByTestId('trash-restore-doc-1')).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(within(rowOf('doc-1')).getByTestId('trash-remove-doc-1')).toHaveAttribute('aria-disabled', 'true')
    expect(within(rowOf('doc-2')).getByTestId('trash-restore-doc-2')).not.toHaveAttribute('aria-disabled')
    expect(within(rowOf('doc-2')).getByTestId('trash-remove-doc-2')).not.toHaveAttribute('aria-disabled')

    await act(async () => {
      finish()
    })
    await waitFor(() =>
      expect(within(rowOf('doc-1')).getByTestId('trash-restore-doc-1')).not.toHaveAttribute('aria-disabled'),
    )
  })
})

// A row's Restore removes the row it sits on once the lists refetch. The button keeps focus
// while the call runs (aria-disabled, not disabled), and when the row leaves, focus is handed
// on: the next row's checkbox, else the previous one's, else the same fallback chain a confirm
// uses (select-all, the filter field, the page heading).
describe('Trash page (member): focus after a row Restore', () => {
  const restoreButton = (id: string) => within(rowOf(id)).getByTestId(`trash-restore-${id}`)
  const checkbox = (title: string) => screen.getByRole('checkbox', { name: `Select ${isolate(title)}` })

  it('keeps focus on Restore while the call runs, and a second activation does nothing', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(restoreMyTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderPage()

    const button = restoreButton('doc-1')
    button.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
    expect(button).toHaveFocus()
    expect(button).not.toBeDisabled()

    await user.keyboard('{Enter}')
    expect(restoreMyTrash).toHaveBeenCalledTimes(1)

    await act(async () => {
      finish()
    })
  })

  it('hands focus to the next row’s checkbox when the restored row leaves', async () => {
    const user = userEvent.setup()
    await renderPage()
    restoreButton('doc-1').focus()
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    await waitFor(() => expect(checkbox('Board-minutes.docx')).toHaveFocus())
  })

  it('hands focus to the previous row’s checkbox when the restored row was the last', async () => {
    const user = userEvent.setup()
    await renderPage()
    restoreButton('doc-3').focus()
    listMock.mockResolvedValue({ items: [ENTRY, ENTRY_2], next_page_token: '' })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-3')).toBeNull())
    await waitFor(() => expect(checkbox('Board-minutes.docx')).toHaveFocus())
  })

  it('leaves focus alone when the user has already moved on', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(restoreMyTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderPage()
    restoreButton('doc-1').focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(restoreButton('doc-1')).toHaveAttribute('aria-disabled', 'true'))
    const elsewhere = screen.getByRole('searchbox', { name: 'Filter trash' })
    elsewhere.focus()
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await act(async () => {
      finish()
    })

    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    expect(elsewhere).toHaveFocus()
  })

  it('does not take focus when the restore failed and the row stayed', async () => {
    const user = userEvent.setup()
    vi.mocked(restoreMyTrash).mockRejectedValue(new Error('boom'))
    await renderPage()
    restoreButton('doc-1').focus()

    await user.keyboard('{Enter}')

    await waitFor(() => expect(notify.warning).toHaveBeenCalled())
    await waitFor(() => expect(restoreButton('doc-1')).not.toHaveAttribute('aria-disabled'))
    expect(restoreButton('doc-1')).toHaveFocus()
  })

  it('lands on the filter field when the last row of a filtered list was restored', async () => {
    const user = userEvent.setup()
    await renderPage()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'forecast')
    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-2')).toBeNull())
    restoreButton('doc-1').focus()
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveFocus())
  })

  it('lands on the page heading when the only row was restored (the toolbar is gone)', async () => {
    const user = userEvent.setup()
    listMock.mockResolvedValue({ items: [ENTRY], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')
    restoreButton('doc-1').focus()
    listMock.mockResolvedValue({ items: [], next_page_token: '' })

    await user.keyboard('{Enter}')

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('a bulk Restore that empties the list lands on the page heading, not <body>', async () => {
    const user = userEvent.setup()
    listMock.mockResolvedValue({ items: [ENTRY], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')
    await selectRow(user, 'Q3-forecast.xlsx')
    listMock.mockResolvedValue({ items: [], next_page_token: '' })

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Restore' }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })
})

describe('Trash page (member): focus after a confirm removes its opener', () => {
  const removeFirstRow = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
  }

  it('lands on the select-all checkbox while rows remain', async () => {
    const user = userEvent.setup()
    await renderPage()
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })

    await removeFirstRow(user)

    await waitFor(() => expect(screen.queryByTestId('my-trash-row-doc-1')).toBeNull())
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus())
  })

  it('lands on the page heading when the list empties', async () => {
    const user = userEvent.setup()
    listMock.mockResolvedValue({ items: [ENTRY], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')
    listMock.mockResolvedValue({ items: [], next_page_token: '' })

    await removeFirstRow(user)

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('goes back to the opener when the removal failed and the row is still there', async () => {
    const user = userEvent.setup()
    await renderPage()
    vi.mocked(clearFromMyTrash).mockRejectedValue(new Error('boom'))

    await removeFirstRow(user)

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() =>
      expect(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i })).toHaveFocus(),
    )
  })

  it('leaves the bar’s Remove to the select-all box once the rows have gone', async () => {
    const user = userEvent.setup()
    await renderPage()
    await selectRow(user, 'Q3-forecast.xlsx')
    listMock.mockResolvedValue({ items: [ENTRY_2, ENTRY_3], next_page_token: '' })
    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'Remove from my trash' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus())
  })
})

describe('Trash page (member): in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('reads the page in Arabic: title, lead, filter, summary, meta line and row buttons', async () => {
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('المهملات')
    expect(screen.getByRole('searchbox', { name: 'تصفية المهملات' })).toHaveAttribute('placeholder', 'تصفية حسب الاسم…')
    expect(screen.getByTestId('result-summary')).toHaveTextContent('3 عناصر')
    await waitFor(() => expect(rowOf('doc-1').textContent).toContain('من Legal › Contracts ·'))
    const q3 = isolate('Q3-forecast.xlsx')
    expect(within(rowOf('doc-1')).getByRole('button', { name: `استعادة ${q3}` })).toBeInTheDocument()
    expect(within(rowOf('doc-1')).getByRole('button', { name: `إزالة ${q3} من مهملاتي` })).toBeInTheDocument()
  })

  it('says N+ عنصر while there is another page', async () => {
    listMock.mockResolvedValue({ items: ALL, next_page_token: 'tok-2' })
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')
    expect(screen.getByTestId('result-summary')).toHaveTextContent(`${more('3')} عنصر`)
  })

  it('the selection label reads with its Arabic plural, and the bulk dialog never says "نهائي"', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await screen.findByTestId('my-trash-row-doc-1')
    await user.click(screen.getByRole('checkbox', { name: `تحديد ${isolate('Q3-forecast.xlsx')}` }))
    await user.click(screen.getByRole('checkbox', { name: `تحديد ${isolate('Board-minutes.docx')}` }))
    expect(screen.getByTestId('selection-bar')).toHaveAccessibleName('عنصران محدَّدان')

    await user.click(within(screen.getByTestId('selection-bar')).getByRole('button', { name: 'إزالة من مهملاتي' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('إزالة العناصر المحددة من مهملاتك؟')
    expect(dialog).toHaveTextContent('لم تُمحَ، ولا يزال بإمكان المسؤول استعادتها.')
    expect(dialog.textContent).not.toMatch(/نهائي|للأبد|التراجع/)
  })

  it('names the empty state in Arabic', async () => {
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)
    expect(await screen.findByRole('heading', { level: 2, name: 'المهملات فارغة' })).toBeInTheDocument()
    expect(screen.getByText('يظهر هنا كل ما تحذفه تحسبًا لحاجتك إليه.')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------------
const ADMIN_ID = 'u-admin'
const asAdmin = (role: 'admin' | 'owner' = 'admin') =>
  useAuthStore.setState({
    user: { id: ADMIN_ID, email: 'a@example.com', display_name: 'Ada Admin', role, tenant_id: 't-1' } as never,
    tenantId: 't-1',
    isAuthenticated: true,
    isHydrating: false,
    hydrationPromise: null,
  })

// doc-1 is the administrator's own (it is also in the per-user list); doc-2 is Bob's; doc-3 is
// Cara's, who has already cleared it from her trash; doc-4 is under legal hold.
const A_MINE: TrashEntry = { ...ENTRY, deleted_by: ADMIN_ID, deleted_by_name: 'Ada Admin' }
const A_BOB: TrashEntry = { ...ENTRY_2, deleted_by_name: 'Bob Reviewer', deleted_at: '2026-08-02T10:00:00Z' }
const A_CLEARED: TrashEntry = {
  ...ENTRY_3,
  id: 'doc-3',
  title: 'Cleared-memo.pdf',
  workspace_id: 'ws-1',
  deleted_by_name: 'Cara Clerk',
  deleted_at: '2026-08-01T10:00:00Z',
  user_cleared: true,
}
const A_HOLD: TrashEntry = {
  ...ENTRY,
  id: 'doc-4',
  title: 'Hold-contract.pdf',
  folder_id: undefined,
  lifecycle_state: 'LIFECYCLE_STATE_LEGAL_HOLD',
  deleted_by_name: 'Dan Counsel',
  deleted_at: '2026-07-30T10:00:00Z',
}
const F_MINE: TrashedFolder = {
  id: 'fo-a',
  name: 'Old drafts',
  workspace_id: 'ws-1',
  workspace_name: 'Legal',
  visibility: 'shared',
  deleted_by: ADMIN_ID,
  deleted_at: '2026-08-04T10:00:00Z',
  cohort_docs: 3,
  restorable: true,
}
const F_PRIVATE: TrashedFolder = {
  id: 'fo-b',
  name: 'Secret plans',
  workspace_id: 'ws-2',
  workspace_name: 'Finance',
  visibility: 'private',
  deleted_by: 'u-other',
  deleted_at: '2026-07-29T10:00:00Z',
  cohort_docs: 0,
  restorable: false,
}
const ADMIN_DOCS = [A_MINE, A_BOB, A_CLEARED, A_HOLD]
const FOLDERS = [F_MINE, F_PRIVATE]

const ADMIN_ROWS = ['trash-folder-row-fo-a', 'trash-row-doc-1', 'trash-row-doc-2', 'trash-row-doc-3', 'trash-row-doc-4', 'trash-folder-row-fo-b']

const axiosError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`RAW-TRANSPORT-TEXT ${status}`), { isAxiosError: true, response: { status, data } })

const adminRow = (id: string) => screen.getByTestId(`trash-row-${id}`)
const folderRow = (id: string) => screen.getByTestId(`trash-folder-row-${id}`)
const selectAdmin = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole('checkbox', { name: `Select ${isolate(name)}` }))
const typeInto = (value: string) => fireEvent.change(screen.getByTestId('typed-confirm-input'), { target: { value } })
const bar = () => screen.getByTestId('selection-bar')

function setUpAdmin() {
  asAdmin()
  routeSearch = {}
  vi.mocked(listTrash).mockReset().mockResolvedValue({ items: ADMIN_DOCS, next_page_token: '' })
  vi.mocked(listTrashedFolders).mockReset().mockResolvedValue(FOLDERS)
  listMock.mockReset().mockResolvedValue({ items: [A_MINE], next_page_token: '' })
  vi.mocked(listEmptyFolders).mockReset().mockResolvedValue({ items: [], count: 0, truncated: false })
  vi.mocked(cleanupEmptyFolders).mockReset().mockResolvedValue({ deleted: 0, more_remaining: false, items: [] })
  vi.mocked(restoreFromTrash).mockReset().mockResolvedValue(undefined)
  vi.mocked(restoreFolderFromTrash).mockReset().mockResolvedValue(undefined)
  vi.mocked(purgeFromTrash).mockReset().mockResolvedValue(undefined)
  vi.mocked(purgeFolderFromTrash).mockReset().mockResolvedValue({ folders_deleted: 1, documents_deleted: 0 })
  vi.mocked(emptyTrash).mockReset().mockResolvedValue({ purged_folders: 2, purged_documents: 4, skipped: [] })
}

async function renderAdmin() {
  const utils = renderWithProviders(<Page />)
  await screen.findByTestId('trash-row-doc-1')
  await screen.findByTestId('trash-folder-row-fo-a')
  return utils
}

describe('Trash page (admin): the list', () => {
  beforeEach(setUpAdmin)

  it('defaults to Deleted by anyone: documents and folder cohorts together, newest first', async () => {
    await renderAdmin()
    const ids = screen.getAllByTestId(/^trash-(folder-)?row-/).map((r) => r.dataset.testid)
    expect(ids).toEqual(ADMIN_ROWS)
    expect(within(screen.getByTestId('trash-segments')).getByRole('button', { name: 'Deleted by anyone' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByTestId('result-summary')).toHaveTextContent('6 items')
    // The old tabs are gone: two segments replace them.
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('has one h1, the admin lead, the Empty trash button and a named segment group', async () => {
    await renderAdmin()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText(/Restore deleted items, or delete them permanently/)).toBeInTheDocument()
    expect(screen.getByTestId('empty-trash')).toBeEnabled()
    expect(screen.getByRole('group', { name: 'Deleted by' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toBeInTheDocument()
  })

  it('names who deleted each document, and the viewer on a folder they deleted', async () => {
    await renderAdmin()
    expect(within(adminRow('doc-2')).getByText('Bob Reviewer')).toBeInTheDocument()
    expect(within(folderRow('fo-a')).getByText('Ada Admin')).toBeInTheDocument()
    // A folder somebody else deleted carries an id only (BB-209): no name to show.
    expect(folderRow('fo-b')).not.toHaveTextContent('Ada Admin')
    expect(within(folderRow('fo-b')).getAllByRole('cell').some((c) => c.textContent === '—')).toBe(true)
  })

  it('Deleted by me lists the administrator’s own documents and own folders, and nothing else', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(screen.getByTestId('trash-seg-me'))

    expect(screen.getAllByTestId(/^trash-(folder-)?row-/).map((r) => r.dataset.testid)).toEqual([
      'trash-folder-row-fo-a',
      'trash-row-doc-1',
    ])
    expect(screen.getByTestId('result-summary')).toHaveTextContent('2 items')
    // The segment is a filter: the summary offers the way back.
    expect(within(screen.getByTestId('result-summary')).getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })

  it('shows skeleton rows, busy, while the lists load', async () => {
    vi.mocked(listTrash).mockReset().mockReturnValue(new Promise(() => {}))
    renderWithProviders(<Page />)
    expect(await screen.findByRole('table')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Trash is empty')).toBeNull()
  })

  it('summarises with N+ items while the active segment has another page', async () => {
    vi.mocked(listTrash).mockResolvedValue({ items: ADMIN_DOCS, next_page_token: 'tok-2' })
    await renderAdmin()
    expect(screen.getByTestId('result-summary')).toHaveTextContent(`${more('6')} items`)
  })
})

describe('Trash page (admin): rows and markers', () => {
  beforeEach(setUpAdmin)

  it('a folder row hides Restore when it is not restorable, and shows the lock named "Private" for a private folder', async () => {
    await renderAdmin()
    expect(within(folderRow('fo-a')).getByTestId('trash-folder-restore-fo-a')).toBeInTheDocument()
    expect(within(folderRow('fo-b')).queryByTestId('trash-folder-restore-fo-b')).toBeNull()
    expect(within(folderRow('fo-b')).getByTestId('trash-folder-purge-fo-b')).toBeInTheDocument()
    expect(within(folderRow('fo-b')).getByRole('img', { name: 'Private' })).toBeInTheDocument()
    expect(within(folderRow('fo-a')).queryByRole('img', { name: 'Private' })).toBeNull()
  })

  it('says how many documents a folder cohort brings back, or that it is empty', async () => {
    await renderAdmin()
    await waitFor(() => expect(folderRow('fo-a').textContent).toContain('From Legal ·'))
    expect(folderRow('fo-a').textContent).toContain('3 documents')
    expect(folderRow('fo-b').textContent).toContain('Empty folder')
  })

  it('a cleared-by-user row keeps its badge and its hint; a legal-hold row shows the hold badge', async () => {
    await renderAdmin()
    const badge = within(adminRow('doc-3')).getByTestId('trash-cleared-badge')
    expect(badge).toHaveTextContent('Removed from their trash')
    const hintId = badge.getAttribute('aria-describedby')!
    expect(document.getElementById(hintId)).toHaveTextContent(/you can still restore it here/)
    expect(within(adminRow('doc-1')).queryByTestId('trash-cleared-badge')).toBeNull()
    expect(within(adminRow('doc-4')).getByTestId('lifecycle-badge')).toHaveTextContent('Legal hold')
    expect(within(adminRow('doc-2')).queryByTestId('lifecycle-badge')).toBeNull()
  })

  it('offers the kebab (Remove from my trash) only on the administrator’s own uncleared documents; a folder cohort has its own (Open workspace)', async () => {
    await renderAdmin()
    // doc-1 is in the per-user list; the cleared doc-3 and Bob's doc-2 are in the tenant list only.
    await waitFor(() => expect(within(adminRow('doc-1')).getByTestId('trash-menu-doc-1')).toBeInTheDocument())
    expect(within(adminRow('doc-2')).queryByTestId('trash-menu-doc-2')).toBeNull()
    expect(within(adminRow('doc-3')).queryByTestId('trash-menu-doc-3')).toBeNull()
    // QA #20: folder rows get the "⋯" menu too.
    expect(within(folderRow('fo-a')).getByTestId('trash-menu-fo-a')).toBeInTheDocument()
    expect(within(folderRow('fo-b')).getByTestId('trash-menu-fo-b')).toBeInTheDocument()
  })
})

describe('Trash page (admin): Delete forever', () => {
  beforeEach(setUpAdmin)

  it('a document row opens a typed confirm for its title; confirm calls purgeFromTrash(id)', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Permanently delete document?' })).toBeInTheDocument()
    expect(dialog.textContent).toContain('Board-minutes.docx')
    expect(screen.getByTestId('typed-confirm-input')).toHaveFocus()
    const confirm = screen.getByTestId('trash-purge-confirm')
    expect(confirm).toBeDisabled()
    typeInto('Board-minutes.docx')
    expect(confirm).toBeEnabled()
    await user.click(confirm)

    await waitFor(() => expect(purgeFromTrash).toHaveBeenCalledWith('doc-2', SILENT))
    expect(purgeFromTrash).toHaveBeenCalledTimes(1)
    expect(purgeFolderFromTrash).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Permanently deleted 1 of 1'))
  })

  it('a folder row opens a typed confirm for its name; confirm calls purgeFolderFromTrash(id)', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(within(folderRow('fo-a')).getByTestId('trash-folder-purge-fo-a'))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Permanently delete folder?' })).toBeInTheDocument()
    expect(dialog.textContent).toContain(
      `This permanently deletes “${isolate('Old drafts')}”, every subfolder deleted with it and its documents (3)`,
    )
    typeInto('Old drafts')
    await user.click(screen.getByTestId('trash-folder-purge-confirm'))

    await waitFor(() => expect(purgeFolderFromTrash).toHaveBeenCalledWith('fo-a', SILENT))
    expect(purgeFromTrash).not.toHaveBeenCalled()
  })

  it('a wrong word keeps the confirm disabled and purges nothing', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('board-minutes.docx')
    expect(screen.getByTestId('trash-purge-confirm')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(purgeFromTrash).not.toHaveBeenCalled()
  })

  it('bulk Delete forever needs DELETE (the field is dir=ltr) and purges only the selected rows', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Old drafts')
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Delete the selected items forever?' })).toBeInTheDocument()
    expect(dialog.textContent).toContain('Selected items: 2.')
    expect(screen.getByTestId('typed-confirm-input')).toHaveAttribute('dir', 'ltr')
    expect(within(dialog).getByText('DELETE')).toHaveAttribute('dir', 'ltr')
    typeInto('delete')
    expect(screen.getByTestId('trash-bulk-purge-confirm')).toBeDisabled()
    typeInto('DELETE')
    await user.click(screen.getByTestId('trash-bulk-purge-confirm'))

    await waitFor(() => expect(purgeFromTrash).toHaveBeenCalledTimes(1))
    expect(purgeFromTrash).toHaveBeenCalledWith('doc-2', SILENT)
    expect(purgeFolderFromTrash).toHaveBeenCalledTimes(1)
    expect(purgeFolderFromTrash).toHaveBeenCalledWith('fo-a', SILENT)
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Permanently deleted 2 of 2'))
  })

  it('reports rows the server refused (409 retention, 423 legal hold) as skipped, not failed', async () => {
    const user = userEvent.setup()
    vi.mocked(purgeFromTrash).mockImplementation(async (id: string) => {
      if (id === 'doc-2') throw axiosError(409)
      if (id === 'doc-4') throw axiosError(423, { type: 'LEGAL_HOLD', message: 'held' })
    })
    await renderAdmin()
    await selectAdmin(user, 'Q3-forecast.xlsx')
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Hold-contract.pdf')
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))
    await screen.findByRole('alertdialog')
    typeInto('DELETE')
    // The one that went is gone from the refetched list; the two that were refused are not.
    vi.mocked(listTrash).mockResolvedValue({ items: [A_BOB, A_CLEARED, A_HOLD], next_page_token: '' })
    await user.click(screen.getByTestId('trash-bulk-purge-confirm'))

    await waitFor(() => expect(notify.warning).toHaveBeenCalledTimes(1))
    expect(notify.warning).toHaveBeenCalledWith('Permanently deleted 1 of 3', {
      description: 'Skipped (legal hold or retention): 2',
    })
    expect(notify.error).not.toHaveBeenCalled()
    // The refused rows stay selected so they can be looked at again.
    await waitFor(() => expect(bar()).toHaveAccessibleName('2 selected'))
  })

  it('never raises a toast that carries a raw transport error', async () => {
    const user = userEvent.setup()
    vi.mocked(purgeFromTrash).mockRejectedValue(axiosError(500))
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('Board-minutes.docx')
    await user.click(screen.getByTestId('trash-purge-confirm'))

    await waitFor(() => expect(notify.warning).toHaveBeenCalled())
    const all = [...vi.mocked(notify.warning).mock.calls, ...vi.mocked(notify.error).mock.calls].flat().map((a) => JSON.stringify(a))
    expect(all.join(' ')).not.toContain('RAW-TRANSPORT-TEXT')
  })

  it('only the row being purged waits; the others stay usable', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(purgeFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('Board-minutes.docx')
    await user.click(screen.getByTestId('trash-purge-confirm'))

    await waitFor(() =>
      expect(within(adminRow('doc-2')).getByTestId('trash-restore-doc-2')).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(within(adminRow('doc-3')).getByTestId('trash-restore-doc-3')).not.toHaveAttribute('aria-disabled')
    expect(within(adminRow('doc-3')).getByTestId('trash-purge-doc-3')).not.toHaveAttribute('aria-disabled')

    await act(async () => {
      finish()
    })
  })

  it('a bulk action never reaches a row that left the list while the dialog was open', async () => {
    const user = userEvent.setup()
    const { client } = await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Cleared-memo.pdf')
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))
    await screen.findByRole('alertdialog')

    // Somebody restores doc-2 from elsewhere while the dialog is open.
    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin-trash'] })
    })
    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    expect(screen.getByRole('alertdialog').textContent).toContain('Selected items: 1.')

    typeInto('DELETE')
    await user.click(screen.getByTestId('trash-bulk-purge-confirm'))
    await waitFor(() => expect(purgeFromTrash).toHaveBeenCalledTimes(1))
    expect(purgeFromTrash).toHaveBeenCalledWith('doc-3', SILENT)
  })

  it('keeps its count steady while it purges and fades out (the rows leaving the list must not turn it into "0")', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Cleared-memo.pdf')
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))
    await screen.findByRole('alertdialog')
    typeInto('DELETE')

    // Every text the dialog shows from here on.
    const seen: string[] = []
    const watch = new MutationObserver(() => {
      const dialog = screen.queryByRole('alertdialog')
      if (dialog) seen.push(dialog.textContent ?? '')
    })
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
    // The purge goes through, and the refetch no longer lists the two rows.
    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_HOLD], next_page_token: '' })
    await user.click(screen.getByTestId('trash-bulk-purge-confirm'))
    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    watch.disconnect()

    expect(seen.filter((text) => /Selected items: \d+/.test(text))).not.toHaveLength(0)
    expect(seen.some((text) => text.includes('Selected items: 0'))).toBe(false)
  })

  it('opens the typed confirm on its input and returns to the row button on Cancel', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    const button = within(adminRow('doc-2')).getByTestId('trash-purge-doc-2')
    await user.click(button)
    await screen.findByRole('alertdialog')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(button).toHaveFocus()
  })
})

describe('Trash page (admin): the purge confirm waits only for its own rows', () => {
  beforeEach(setUpAdmin)

  it('is not held by an action running on another row', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(restoreFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderAdmin()

    // Restore on doc-3 is running (the whole page is "busy"); doc-2 is a different row.
    await user.click(within(adminRow('doc-3')).getByTestId('trash-restore-doc-3'))
    await waitFor(() =>
      expect(within(adminRow('doc-3')).getByTestId('trash-restore-doc-3')).toHaveAttribute('aria-disabled', 'true'),
    )
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('Board-minutes.docx')

    expect(screen.getByTestId('trash-purge-confirm')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    await user.click(screen.getByTestId('trash-purge-confirm'))
    await waitFor(() => expect(purgeFromTrash).toHaveBeenCalledWith('doc-2', SILENT))

    await act(async () => {
      finish()
    })
  })

  it('shows loading while its own rows are being purged', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(purgeFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('Board-minutes.docx')
    await user.click(screen.getByTestId('trash-purge-confirm'))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled())
    expect(screen.getByTestId('trash-purge-confirm')).toBeDisabled()

    await act(async () => {
      finish()
    })
  })
})

describe('Trash page (admin): Restore', () => {
  beforeEach(setUpAdmin)

  it('a row restores through the tenant route (folders through the folder route)', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(within(adminRow('doc-2')).getByTestId('trash-restore-doc-2'))
    await waitFor(() => expect(restoreFromTrash).toHaveBeenCalledWith('doc-2', SILENT))
    expect(restoreMyTrash).not.toHaveBeenCalled()

    await user.click(within(folderRow('fo-a')).getByTestId('trash-folder-restore-fo-a'))
    await waitFor(() => expect(restoreFolderFromTrash).toHaveBeenCalledWith('fo-a', SILENT))
  })

  it('bulk Restore skips non-restorable folders', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Secret plans')
    await user.click(within(bar()).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(restoreFromTrash).toHaveBeenCalledTimes(1))
    expect(restoreFromTrash).toHaveBeenCalledWith('doc-2', SILENT)
    expect(restoreFolderFromTrash).not.toHaveBeenCalled()
  })

  it('bulk Restore is disabled when no selected row is restorable', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Secret plans')
    expect(within(bar()).getByRole('button', { name: 'Restore' })).toBeDisabled()
    expect(within(bar()).getByRole('button', { name: 'Delete forever' })).toBeEnabled()
    await selectAdmin(user, 'Board-minutes.docx')
    expect(within(bar()).getByRole('button', { name: 'Restore' })).toBeEnabled()
  })
})

describe('Trash page (admin): focus after a row Restore or a bulk Restore', () => {
  beforeEach(setUpAdmin)
  const box = (name: string) => screen.getByRole('checkbox', { name: `Select ${isolate(name)}` })

  it('a row Restore keeps focus on its button while it runs, then hands it to the next row’s checkbox', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    vi.mocked(restoreFromTrash).mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await renderAdmin()
    const button = within(adminRow('doc-2')).getByTestId('trash-restore-doc-2')
    button.focus()

    await user.keyboard('{Enter}')
    await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'))
    expect(button).toHaveFocus()

    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })
    await act(async () => {
      finish()
    })

    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    await waitFor(() => expect(box('Cleared-memo.pdf')).toHaveFocus())
  })

  it('a folder row’s Restore hands focus to the previous row when it was the last', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    within(folderRow('fo-a')).getByTestId('trash-folder-restore-fo-a').focus()
    vi.mocked(listTrashedFolders).mockResolvedValue([F_PRIVATE])

    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('trash-folder-row-fo-a')).toBeNull())
    // fo-a was the first row: the next one, the administrator's own document, takes focus.
    await waitFor(() => expect(box('Q3-forecast.xlsx')).toHaveFocus())
  })

  it('restoring the last row of a filtered list lands on the filter field', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'board')
    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-1')).toBeNull())
    within(adminRow('doc-2')).getByTestId('trash-restore-doc-2').focus()
    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })

    await user.keyboard('{Enter}')

    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveFocus())
  })

  it('restoring the only row of the whole trash lands on the page heading', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockResolvedValue({ items: [A_BOB], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    within(adminRow('doc-2')).getByTestId('trash-restore-doc-2').focus()
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })

    await user.keyboard('{Enter}')

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('a bulk Restore that empties the trash lands on the page heading, not <body>', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockResolvedValue({ items: [A_BOB], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    await selectAdmin(user, 'Board-minutes.docx')
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })

    await user.click(within(bar()).getByRole('button', { name: 'Restore' }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('a bulk Restore that empties a filtered list lands on the filter field', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'board')
    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-1')).toBeNull())
    await selectAdmin(user, 'Board-minutes.docx')
    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })

    await user.click(within(bar()).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveFocus())
  })
})

describe('Trash page (admin): selection and filter', () => {
  beforeEach(setUpAdmin)

  it('swaps the toolbar for the bar: Clear, Restore and the destructive Delete forever', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    expect(bar()).toHaveAccessibleName('1 selected')
    expect(within(bar()).getByRole('button', { name: 'Clear' })).toBeInTheDocument()
    expect(within(bar()).getByRole('button', { name: 'Delete forever' })).toHaveClass('bg-destructive')
    // The admin bar has no Remove from my trash: that is the row's kebab.
    expect(within(bar()).queryByRole('button', { name: 'Remove from my trash' })).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByTestId('trash-segments')).toBeNull()
  })

  it('Clear empties the selection and returns focus to the select-all checkbox', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }))
    expect(screen.queryByTestId('selection-bar')).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus()
  })

  it('prunes the selection to the rows still shown when a refetch drops one, and the next action reaches the remaining row only', async () => {
    const user = userEvent.setup()
    const { client } = await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Cleared-memo.pdf')
    expect(bar()).toHaveAccessibleName('2 selected')

    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin-trash'] })
    })
    await waitFor(() => expect(bar()).toHaveAccessibleName('1 selected'))

    await user.click(within(bar()).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(restoreFromTrash).toHaveBeenCalledTimes(1))
    expect(restoreFromTrash).toHaveBeenCalledWith('doc-3', SILENT)
  })

  it('prunes the selection when the ?workspace= scope narrows the rows', async () => {
    const user = userEvent.setup()
    const { client, rerender } = await renderAdmin()
    await selectAdmin(user, 'Board-minutes.docx')
    await selectAdmin(user, 'Secret plans')
    expect(bar()).toHaveAccessibleName('2 selected')

    routeSearch = { workspace: 'ws-2' }
    rerender(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    )
    // Only the Finance folder is in ws-2; the Legal document drops out of the selection.
    await waitFor(() => expect(bar()).toHaveAccessibleName('1 selected'))
    expect(screen.getByRole('checkbox', { name: `Select ${isolate('Secret plans')}` })).toBeChecked()
  })

  it('filters by name (trimmed, case-insensitive) over documents and folders, and keeps the summary honest', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), '  DRAFTS ')
    expect(screen.getAllByTestId(/^trash-(folder-)?row-/).map((r) => r.dataset.testid)).toEqual(['trash-folder-row-fo-a'])
    expect(screen.getByTestId('result-summary')).toHaveTextContent('1 item')
  })

  it('no match: the table says so, and Clear filters empties the query and returns the segment to Deleted by anyone', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(screen.getByTestId('trash-seg-me'))
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'zzz')

    expect(screen.getByText('Nothing in the trash matches these filters.')).toBeInTheDocument()
    expect(screen.queryByText('Trash is empty')).toBeNull()
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Clear filters' }))

    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveValue('')
    expect(screen.getByRole('searchbox', { name: 'Filter trash' })).toHaveFocus()
    expect(within(screen.getByTestId('trash-segments')).getByRole('button', { name: 'Deleted by anyone' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getAllByTestId(/^trash-(folder-)?row-/)).toHaveLength(6)
  })

  it('select-all selects every rendered row, folders included', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(bar()).toHaveAccessibleName('6 selected')
  })
})

describe('Trash page (admin): states', () => {
  beforeEach(setUpAdmin)

  it('true empty: "Trash is empty" replaces toolbar and table, and Empty trash is disabled', async () => {
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    expect(screen.getByText('Anything you delete shows up here, in case you need it back.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByTestId('trash-segments')).toBeNull()
    expect(screen.getByTestId('empty-trash')).toBeDisabled()
  })

  it('Deleted by me with nothing in it, while others have deleted, says what the segment is for', async () => {
    const user = userEvent.setup()
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([F_PRIVATE])
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    await user.click(screen.getByTestId('trash-seg-me'))

    expect(screen.getByText(/You haven’t deleted anything/)).toBeInTheDocument()
    expect(screen.queryByText('Trash is empty')).toBeNull()
    expect(screen.queryByText('Nothing in the trash matches these filters.')).toBeNull()
  })

  it('a failing primary list shows the error state with Retry, and recovers', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ items: ADMIN_DOCS, next_page_token: '' })
    renderWithProviders(<Page />)

    expect(await screen.findByText("Couldn't load the trash")).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    // The way out of a failed segment stays on the page.
    expect(screen.getByTestId('trash-segments')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('trash-row-doc-1')).toBeInTheDocument()
  })

  it('a failing folder list shows the alert with Retry while the document rows still render', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(FOLDERS)
    renderWithProviders(<Page />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("Couldn't load deleted folders.")
    expect(screen.getByTestId('trash-row-doc-2')).toBeInTheDocument()
    expect(screen.queryByTestId('trash-folder-row-fo-a')).toBeNull()
    // Above the table, not instead of it.
    expect(alert.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('trash-folder-row-fo-a')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a failing folder list never reads as "Trash is empty"', async () => {
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValue(new Error('boom'))
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load deleted folders.")
    expect(screen.queryByText('Trash is empty')).toBeNull()
  })

  it('PF-18: when only the personal list fails, Deleted by anyone still renders (no kebab) and Deleted by me shows its own error with Retry', async () => {
    const user = userEvent.setup()
    listMock.mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ items: [A_MINE], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-1')

    expect(screen.queryByTestId('trash-menu-doc-1')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByTestId('trash-seg-me'))
    expect(await screen.findByText("Couldn't load the trash")).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByTestId('trash-row-doc-1')).toBeInTheDocument()
    // The retry also gave the first segment its kebab back.
    await user.click(screen.getByTestId('trash-seg-anyone'))
    expect(await screen.findByTestId('trash-menu-doc-1')).toBeInTheDocument()
  })
})

describe('Trash page (admin): Load more', () => {
  beforeEach(setUpAdmin)

  it('appends the next page of the tenant list and disappears at the end', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockReset().mockImplementation(async (token?: string) =>
      token ? { items: [A_CLEARED], next_page_token: '' } : { items: [A_MINE, A_BOB], next_page_token: 'tok-2' },
    )
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-1')
    expect(screen.queryByTestId('trash-row-doc-3')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByTestId('trash-row-doc-3')
    expect(screen.getByTestId('trash-row-doc-1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    expect(listTrash).toHaveBeenCalledWith('tok-2')
  })

  it('stops paging when the tenant list repeats its cursor', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockReset().mockImplementation(async (token?: string) =>
      token ? { items: [A_BOB], next_page_token: 'tok-2' } : { items: [A_MINE], next_page_token: 'tok-2' },
    )
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-1')
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByTestId('trash-row-doc-2')
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    expect(listTrash).toHaveBeenCalledTimes(2)
  })

  it('PF-18: Deleted by me pages the personal list, and its summary follows that list', async () => {
    const user = userEvent.setup()
    listMock.mockReset().mockImplementation(async (token?: string) =>
      token ? { items: [], next_page_token: '' } : { items: [A_MINE], next_page_token: 'mine-2' },
    )
    await renderAdmin()
    // The tenant list has no further page: its summary says "6 items".
    expect(screen.getByTestId('result-summary')).toHaveTextContent('6 items')

    await user.click(screen.getByTestId('trash-seg-me'))
    expect(screen.getByTestId('result-summary')).toHaveTextContent(`${more('2')} items`)
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(listMock).toHaveBeenCalledWith('mine-2'))
    expect(listTrash).toHaveBeenCalledTimes(1)
  })
})

describe('Trash page (admin): Remove from my trash', () => {
  beforeEach(setUpAdmin)

  const openRemove = async (user: ReturnType<typeof userEvent.setup>) => {
    await waitFor(() => expect(within(adminRow('doc-1')).getByTestId('trash-menu-doc-1')).toBeInTheDocument())
    await user.click(within(adminRow('doc-1')).getByTestId('trash-menu-doc-1'))
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from my trash' }))
    return screen.findByRole('alertdialog')
  }

  it('the kebab confirms honestly and calls clearFromMyTrash, never an admin route', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    const dialog = await openRemove(user)

    expect(within(dialog).getByRole('heading', { name: 'Remove from your trash?' })).toBeInTheDocument()
    const copy = dialog.textContent ?? ''
    expect(copy).toMatch(/administrator can still recover/i)
    expect(copy).not.toMatch(/permanent|cannot be undone|forever/i)
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(clearFromMyTrash).toHaveBeenCalledWith('doc-1', SILENT))
    expect(purgeFromTrash).not.toHaveBeenCalled()
    expect(purgeFolderFromTrash).not.toHaveBeenCalled()
    expect(emptyTrash).not.toHaveBeenCalled()
    expect(restoreFromTrash).not.toHaveBeenCalled()
  })

  it('lands on a stable place when the removed row (and its kebab) is gone', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    const dialog = await openRemove(user)
    // The row stays in the tenant list (hiding it from the personal list erases nothing),
    // but its kebab goes: it is no longer in the viewer's own trash.
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.queryByTestId('trash-menu-doc-1')).toBeNull())
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus())
  })
})

describe('Trash page (admin): focus after a delete removes its opener', () => {
  beforeEach(setUpAdmin)

  it('a row purge lands on the select-all checkbox while rows remain', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    vi.mocked(listTrash).mockResolvedValue({ items: [A_MINE, A_CLEARED, A_HOLD], next_page_token: '' })
    await user.click(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2'))
    await screen.findByRole('alertdialog')
    typeInto('Board-minutes.docx')
    await user.click(screen.getByTestId('trash-purge-confirm'))

    await waitFor(() => expect(screen.queryByTestId('trash-row-doc-2')).toBeNull())
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveFocus())
  })

  it('a bulk purge that empties the trash lands on the page heading (Empty trash is disabled then)', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockResolvedValue({ items: [A_BOB], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    await selectAdmin(user, 'Board-minutes.docx')
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))
    await screen.findByRole('alertdialog')
    typeInto('DELETE')
    await user.click(screen.getByTestId('trash-bulk-purge-confirm'))

    expect(await screen.findByRole('heading', { level: 2, name: 'Trash is empty' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })
})

describe('Trash page (admin): Empty trash', () => {
  beforeEach(setUpAdmin)

  it('opens an EMPTY typed confirm (dir=ltr) with the tenant-wide counts, and empties after the word', async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await user.click(screen.getByTestId('empty-trash'))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'Empty trash?' })).toBeInTheDocument()
    expect(dialog.textContent).toContain('(folders: 2, documents: 4)')
    expect(screen.getByTestId('typed-confirm-input')).toHaveAttribute('dir', 'ltr')
    expect(screen.getByTestId('empty-trash-confirm')).toBeDisabled()
    typeInto('EMPTY')
    await user.click(screen.getByTestId('empty-trash-confirm'))

    await waitFor(() => expect(emptyTrash).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Emptied the trash: 2 folders and 4 documents deleted'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('counts "N+" documents while the tenant list has another page', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockResolvedValue({ items: ADMIN_DOCS, next_page_token: 'tok-2' })
    await renderAdmin()
    await user.click(screen.getByTestId('empty-trash'))
    expect((await screen.findByRole('alertdialog')).textContent).toContain(`documents: ${more('4')}`)
  })

  it('a warning toast lists what the server skipped (legal hold or retention)', async () => {
    const user = userEvent.setup()
    vi.mocked(emptyTrash).mockResolvedValue({
      purged_folders: 1,
      purged_documents: 3,
      skipped: [
        { id: 'doc-4', type: 'document', name: 'Hold-contract.pdf', reason: 'legal hold' },
        { id: 'fo-b', type: 'folder', reason: 'retention' },
      ],
    })
    await renderAdmin()
    await user.click(screen.getByTestId('empty-trash'))
    await screen.findByRole('alertdialog')
    typeInto('EMPTY')
    await user.click(screen.getByTestId('empty-trash-confirm'))

    await waitFor(() => expect(notify.warning).toHaveBeenCalledTimes(1))
    expect(notify.warning).toHaveBeenCalledWith('Emptied the trash: 1 folders and 3 documents deleted', {
      description: 'Skipped (legal hold or retention): 2',
    })
    expect(notify.success).not.toHaveBeenCalled()
    // The button that opened it is still there, so focus goes back to it.
    await waitFor(() => expect(screen.getByTestId('empty-trash')).toHaveFocus())
  })

  // The counts in the dialog are what is known; a list that failed to load is not "0".
  it('is disabled while the folder list failed to load (it would state "folders: 0")', async () => {
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValue(new Error('boom'))
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load deleted folders.")
    expect(screen.getByTestId('empty-trash')).toBeDisabled()
  })

  it('is disabled while the tenant document list failed to load (it would state "documents: 0")', async () => {
    vi.mocked(listTrash).mockReset().mockRejectedValue(new Error('boom'))
    renderWithProviders(<Page />)
    expect(await screen.findByText("Couldn't load the trash")).toBeInTheDocument()
    expect(screen.getByTestId('empty-trash')).toBeDisabled()
  })

  it('is enabled again once the failed folder list is retried and loads', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(FOLDERS)
    renderWithProviders(<Page />)
    const alert = await screen.findByRole('alert')
    expect(screen.getByTestId('empty-trash')).toBeDisabled()
    await user.click(within(alert).getByRole('button', { name: 'Retry' }))
    await screen.findByTestId('trash-folder-row-fo-a')
    expect(screen.getByTestId('empty-trash')).toBeEnabled()
  })

  it('keeps the counts it opened with when the lists change behind the open dialog', async () => {
    const user = userEvent.setup()
    const { client } = await renderAdmin()
    await user.click(screen.getByTestId('empty-trash'))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('(folders: 2, documents: 4)')

    // Somebody else restores everything while the dialog is open.
    vi.mocked(listTrash).mockResolvedValue({ items: [A_BOB], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin-trash'] })
      await client.invalidateQueries({ queryKey: ['admin-trash-folders'] })
    })
    await waitFor(() => expect(screen.queryByTestId('trash-folder-row-fo-a')).toBeNull())

    expect(screen.getByRole('alertdialog').textContent).toContain('(folders: 2, documents: 4)')
  })

  it('is hidden on a ?workspace= view: it would destroy far more than the list shows', async () => {
    routeSearch = { workspace: 'ws-2' }
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-folder-row-fo-b')
    expect(screen.queryByTestId('empty-trash')).toBeNull()
  })

  it('waits while it runs: the label says so and the rows are read-only', async () => {
    const user = userEvent.setup()
    let finish: (v: { purged_folders: number; purged_documents: number; skipped: never[] }) => void = () => {}
    vi.mocked(emptyTrash).mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await renderAdmin()
    await user.click(screen.getByTestId('empty-trash'))
    await screen.findByRole('alertdialog')
    typeInto('EMPTY')
    await user.click(screen.getByTestId('empty-trash-confirm'))

    await waitFor(() =>
      expect(within(adminRow('doc-2')).getByTestId('trash-restore-doc-2')).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(within(adminRow('doc-2')).getByTestId('trash-purge-doc-2')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('empty-trash')).toBeDisabled()
    expect(screen.getByTestId('empty-trash')).toHaveTextContent('Emptying…')

    await act(async () => {
      finish({ purged_folders: 0, purged_documents: 0, skipped: [] })
    })
  })
})

describe('Trash page (admin): ?workspace= scope', () => {
  beforeEach(setUpAdmin)

  it('shows the scope line with its way back and only that workspace’s rows, documents and folders', async () => {
    routeSearch = { workspace: 'ws-2' }
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-folder-row-fo-b')

    expect(screen.getAllByTestId(/^trash-(folder-)?row-/).map((r) => r.dataset.testid)).toEqual(['trash-folder-row-fo-b'])
    expect(screen.getByText(/Showing items deleted from/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Show all trash' })).toHaveAttribute('href', '/trash')
    expect(screen.queryByText(/Restore deleted items, or delete them permanently/)).toBeNull()
  })

  it('a workspace with nothing in the trash says nothing matches and offers Show all trash, not "Trash is empty"', async () => {
    routeSearch = { workspace: 'ws-9' }
    renderWithProviders(<Page />)

    expect(await screen.findByText('Nothing in the trash matches these filters.')).toBeInTheDocument()
    expect(screen.queryByText('Trash is empty')).toBeNull()
    const table = screen.getByRole('table')
    expect(within(table).getByRole('link', { name: 'Show all trash' })).toHaveAttribute('href', '/trash')
    expect(within(table).queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })
})

// The empty-folder cleanup banner moved to the Workspaces page (QA #20): it is pinned in
// components/workspaces/__tests__/EmptyFolderCleanup.test.tsx. The Trash page no longer scans.
describe('Trash page (admin): no empty-folder cleanup', () => {
  beforeEach(setUpAdmin)

  it('shows no cleanup banner and never scans for empty folders, even when some exist', async () => {
    vi.mocked(listEmptyFolders).mockResolvedValue({ items: [], count: 3, truncated: false })
    await renderAdmin()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('empty-folder-cleanup')).toBeNull()
    expect(listEmptyFolders).not.toHaveBeenCalled()
  })
})

describe('Trash page (admin): in Arabic', () => {
  beforeEach(async () => {
    setUpAdmin()
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
  })
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en')
    })
  })

  it('reads the page in Arabic: segments, filter, summary and the actions', async () => {
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')

    expect(screen.getByRole('group', { name: 'حُذف بواسطة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حذفه أي شخص' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'حذفته أنا' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'تصفية المهملات' })).toBeInTheDocument()
    expect(screen.getByTestId('empty-trash')).toHaveTextContent('إفراغ المهملات')
    expect(within(adminRow('doc-2')).getByRole('button', { name: `حذف ${isolate('Board-minutes.docx')} نهائيًا` })).toBeInTheDocument()
  })

  it('the bulk typed confirm is translated whole, with DELETE kept Latin and dir=ltr', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')
    await user.click(screen.getByRole('checkbox', { name: `تحديد ${isolate('Board-minutes.docx')}` }))
    await user.click(within(bar()).getByRole('button', { name: 'حذف نهائي' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: 'حذف العناصر المحددة نهائيًا؟' })).toBeInTheDocument()
    expect(dialog.textContent).toContain('العناصر المحددة: 1.')
    expect(dialog.textContent).toContain('للتأكيد، اكتب DELETE أدناه.')
    expect(dialog.textContent).not.toMatch(/To confirm/)
    expect(screen.getByTestId('typed-confirm-input')).toHaveAttribute('dir', 'ltr')
    expect(within(dialog).getByRole('textbox', { name: 'اكتب DELETE' })).toBeInTheDocument()
  })

  it('the Empty trash copy comes from the catalogue, in Arabic', async () => {
    const user = userEvent.setup()
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')

    await user.click(screen.getByTestId('empty-trash'))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('المجلدات: 2')
    expect(dialog.textContent).toContain('المستندات: 4')
    expect(dialog.textContent).toContain('اكتب EMPTY للتأكيد.')
  })

  // In an RTL sentence a trailing "+" would land in front of the digits ("+50"): the
  // count and its "+" are isolated as one unit wherever a page builds them.
  it('keeps "N+" whole in the summary and the Empty trash figure', async () => {
    const user = userEvent.setup()
    vi.mocked(listTrash).mockResolvedValue({ items: ADMIN_DOCS, next_page_token: 'tok-2' })
    renderWithProviders(<Page />)
    await screen.findByTestId('trash-row-doc-2')

    expect(screen.getByTestId('result-summary').textContent).toContain(`${more('6')} عنصر`)

    await user.click(screen.getByTestId('empty-trash'))
    const empty = await screen.findByRole('alertdialog')
    expect(empty.textContent).toContain(`المستندات: ${more('4')}`)
  })

  it('says the folder list failed in Arabic', async () => {
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValue(new Error('boom'))
    renderWithProviders(<Page />)
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تحميل المجلدات المحذوفة.')
  })
})

describe('Trash page (admin): accessibility', () => {
  beforeEach(setUpAdmin)

  it.each(AXE_MODES)('table with a selection and the selection bar has no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('trash-row-doc-1')
    await screen.findByTestId('trash-folder-row-fo-a')
    await waitFor(() => expect(folderRow('fo-a').textContent).toContain('Legal'))
    await user.click(screen.getByRole('checkbox', { name: `Select ${isolate('Board-minutes.docx')}` }))
    await screen.findByTestId('selection-bar')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('the table with its toolbar and folder alert has no axe violations (%s)', async (mode) => {
    vi.mocked(listTrashedFolders).mockReset().mockRejectedValue(new Error('boom'))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByRole('alert')
    await screen.findByTestId('trash-row-doc-2')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('the typed confirm open has no axe violations (%s; scans document.body, the dialog is a portal)', async (mode) => {
    const user = userEvent.setup()
    renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('trash-row-doc-2')
    await user.click(screen.getByRole('checkbox', { name: `Select ${isolate('Board-minutes.docx')}` }))
    await user.click(within(bar()).getByRole('button', { name: 'Delete forever' }))
    await screen.findByRole('alertdialog')
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('the Empty trash confirm open has no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('trash-row-doc-2')
    await user.click(screen.getByTestId('empty-trash'))
    await screen.findByRole('alertdialog')
    await expectNoAxeViolations(document.body)
  })

  it.each(AXE_MODES)('true-empty state has no axe violations (%s)', async (mode) => {
    vi.mocked(listTrash).mockResolvedValue({ items: [], next_page_token: '' })
    vi.mocked(listTrashedFolders).mockResolvedValue([])
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByText('Trash is empty')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('no-match state has no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('trash-row-doc-2')
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'zzz')
    await screen.findByText('Nothing in the trash matches these filters.')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('error state has no axe violations (%s)', async (mode) => {
    vi.mocked(listTrash).mockReset().mockRejectedValue(new Error('boom'))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByText("Couldn't load the trash")
    await expectNoAxeViolations(container)
  })
})

describe('Trash page (member): accessibility', () => {
  it.each(AXE_MODES)('table with a selection has no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('my-trash-row-doc-1')
    await waitFor(() => expect(rowOf('doc-1').textContent).toContain('Contracts'))
    await user.click(screen.getByRole('checkbox', { name: `Select ${isolate('Q3-forecast.xlsx')}` }))
    await screen.findByTestId('selection-bar')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('the list with a Load more footer has no axe violations (%s)', async (mode) => {
    listMock.mockResolvedValue({ items: ALL, next_page_token: 'tok-2' })
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByRole('button', { name: 'Load more' })
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('true-empty state has no axe violations (%s)', async (mode) => {
    listMock.mockResolvedValue({ items: [], next_page_token: '' })
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByText('Trash is empty')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('no-match state has no axe violations (%s)', async (mode) => {
    const user = userEvent.setup()
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('my-trash-row-doc-1')
    await user.type(screen.getByRole('searchbox', { name: 'Filter trash' }), 'zzz')
    await screen.findByText('Nothing in the trash matches these filters.')
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('error state has no axe violations (%s)', async (mode) => {
    listMock.mockReset().mockRejectedValue(new Error('boom'))
    const { container } = renderWithProviders(inMode(<Page />, mode))
    await screen.findByText("Couldn't load the trash")
    await expectNoAxeViolations(container)
  })

  it.each(AXE_MODES)('the remove dialog open has no axe violations (%s; scans document.body, the dialog is a portal)', async (mode) => {
    const user = userEvent.setup()
    renderWithProviders(inMode(<Page />, mode))
    await screen.findByTestId('my-trash-row-doc-1')
    await user.click(within(rowOf('doc-1')).getByRole('button', { name: /remove .* from my trash/i }))
    await screen.findByRole('alertdialog')
    await expectNoAxeViolations(document.body)
  })
})
