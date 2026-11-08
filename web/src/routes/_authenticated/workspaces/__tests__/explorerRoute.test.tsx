// The workspace route, switched to the explorer (SP3 Task 21): the route's own contract, through
// the real router and the real provider. What the route decides is checked here: the search it
// validates, the terminal states that replace the page, the page that is the header above the
// explorer card, and Quick look. What the card and the header do on their own has its own tests.
//
// The API modules are mocked. The document viewer is replaced by a stand-in dialog (the real one
// is the whole document page and pulls pdf.js); it records the props the route gives it.

import { act, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, Outlet, RouterProvider, type AnyRouter } from '@tanstack/react-router'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { makeDoc, makeFolder } from '@/components/explorer/__tests__/harness'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { AXE_MODES, expectNoAxeViolations, inMode, type AxeMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'

const documentsApi = vi.hoisted(() => ({ getDocuments: vi.fn(), getVersions: vi.fn() }))
const workspacesApi = vi.hoisted(() => ({ getWorkspace: vi.fn(), getFolders: vi.fn(), getFolder: vi.fn(), listWorkspaceMembers: vi.fn() }))
const viewer = vi.hoisted(() => ({ last: null as null | { open: boolean; onOpenChange(open: boolean): void; documentId: string | null; workspaceId: string } }))
vi.mock('@/api/documents', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/documents')>()), ...documentsApi }))
vi.mock('@/api/workspaces', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/workspaces')>()), ...workspacesApi }))
vi.mock('@/api/intelligence', () => ({ listTagSuggestions: vi.fn().mockResolvedValue({ suggestions: [] }), reviewTagSuggestions: vi.fn() }))
vi.mock('@/hooks/useDocumentDetailGQL', () => ({ useActivityForDocument: () => ({ data: { nodes: [] }, isLoading: false, isError: false }) }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: () => ({ uploadFiles: vi.fn(), uploadVersion: vi.fn() }) }))
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn(), message: vi.fn() } }))
vi.mock('@/components/documents/DocumentViewerModal', async () => {
  const { Dialog, DialogContent, DialogTitle, DialogDescription } = await import('@/components/ui/shadcn/dialog')
  return {
    DocumentViewerModal: (props: { open: boolean; onOpenChange(open: boolean): void; documentId: string | null; workspaceId: string }) => {
      viewer.last = props
      return (
        <Dialog open={props.open} onOpenChange={props.onOpenChange}>
          <DialogContent data-testid="quick-look" data-document={props.documentId} data-workspace={props.workspaceId}>
            <DialogTitle>Quick look</DialogTitle>
            <DialogDescription>The document, in a dialog.</DialogDescription>
          </DialogContent>
        </Dialog>
      )
    },
  }
})

import { Route, WorkspaceUnavailable, workspaceFailureKind } from '../$workspaceId/index'

const WORKSPACE = { id: 'ws-1', name: 'Contracts', document_count: '2', member_count: 1, created_at: '2026-01-01T00:00:00Z' }
const ROOT = makeFolder({ id: 'root', name: 'Root', parent_folder_id: undefined, path: '/' })
const PLAN = makeDoc({ id: 'd1', title: 'plan.pdf' })
const failure = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } })

/** The page under the real router, mounted the way the generated route tree mounts the route. */
async function mount(url = '/workspaces/ws-1', mode: AxeMode = 'light') {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const rootRoute = createRootRoute({ component: () => inMode(<Outlet />, mode) })
  const route = Route.update({ id: '/workspaces/$workspaceId/', path: '/workspaces/$workspaceId/', getParentRoute: () => rootRoute } as never)
  const router: AnyRouter = createRouter({
    routeTree: rootRoute.addChildren([route as never]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 }, mutations: { retry: false } } })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  })
  return Object.assign(view, { router, user: userEvent.setup() })
}

const searchOf = (router: AnyRouter) => router.state.location.search as Record<string, unknown>

beforeEach(() => {
  viewer.last = null
  for (const fn of [...Object.values(documentsApi), ...Object.values(workspacesApi)]) fn.mockReset()
  workspacesApi.getWorkspace.mockResolvedValue(WORKSPACE)
  workspacesApi.getFolders.mockImplementation(async (_ws: string, parentId?: string) => (parentId ? [] : [ROOT]))
  workspacesApi.getFolder.mockResolvedValue(ROOT)
  workspacesApi.listWorkspaceMembers.mockResolvedValue([])
  documentsApi.getDocuments.mockResolvedValue({ documents: [PLAN], pagination: { next_page_token: '' } })
  documentsApi.getVersions.mockResolvedValue([])
  useAuthStore.setState({ user: { id: 'u-1', role: 'owner' } as never })
  useUIStore.setState({ browserViewMode: 'list', explorerPaneOpen: true, explorerSort: { sort: 'name', dir: 'asc' } })
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.setState({ user: null })
})

describe('the route\'s search', () => {
  const validate = (raw: Record<string, unknown>) =>
    (Route.options.validateSearch as (raw: Record<string, unknown>) => Record<string, unknown>)(raw)

  it('keeps the well-formed keys and drops the rest', () => {
    expect(validate({ sort: 'x', folder: 'f1' })).toEqual({ folder: 'f1' })
    expect(validate({ doc: 'd1', q: 'plan', sort: 'size', dir: 'desc', stray: 'x' })).toEqual({ doc: 'd1', q: 'plan', sort: 'size', dir: 'desc' })
  })

  it('returns an explicit undefined for each dropped key (the router merges the raw parent search under it)', () => {
    expect(validate({ sort: 'x', dir: 'sideways', folder: 'f1' })).toStrictEqual({
      folder: 'f1',
      doc: undefined,
      q: undefined,
      sort: undefined,
      dir: undefined,
    })
  })

  // QA #19: the rail is one stored preference on every route (part Q1); the file browser no longer
  // collapses it on arrival.
  it('keeps Home as an icon and is flush (the page is its own frame), with no rail default of its own', () => {
    expect(Route.options.staticData).toEqual({ homeCrumb: 'icon', flush: true })
  })

  it('does not let a bad sort or direction in the URL reach the list request', async () => {
    await mount('/workspaces/ws-1?sort=bogus&dir=sideways')
    await screen.findByRole('region', { name: 'File explorer' })
    await waitFor(() => expect(documentsApi.getDocuments).toHaveBeenCalled())
    // (The page reports a failed list itself, so the request turns the client's own toast off.)
    expect(documentsApi.getDocuments).toHaveBeenCalledWith(
      'ws-1',
      expect.objectContaining({ sort_by: 'title', sort_order: 'SORT_ORDER_ASC' }),
      { suppressErrorToast: true },
    )
  })
})

describe('a workspace that cannot be opened', () => {
  it.each([
    [403, 'workspace-forbidden', "You don't have access to this workspace"],
    [404, 'workspace-not-found', 'Workspace not found'],
    [400, 'workspace-not-found', 'Workspace not found'],
  ])('a %i replaces the page with %s and offers no create or upload affordance', async (status, testId, title) => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(status))
    await mount()
    const box = await screen.findByTestId(testId)
    expect(within(box).getByRole('heading', { name: title })).toBeInTheDocument()
    expect(within(box).getByRole('link', { name: 'Back to workspaces' })).toHaveAttribute('href', '/workspaces')
    expect(screen.queryByTestId('open-upload')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'File explorer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /upload|new folder|new note/i })).not.toBeInTheDocument()
  })

  it('is the dashed card itself, with no second frame around it (PF-40)', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(403))
    const { container } = await mount()
    const box = await screen.findByTestId('workspace-forbidden')
    expect(box).toHaveClass('border-dashed')
    expect(container.querySelectorAll('.shadow-sm, .rounded-2xl')).toHaveLength(0)
  })

  it('opens no Quick look, whatever the URL asks for', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(403))
    await mount('/workspaces/ws-1?doc=d1')
    await screen.findByTestId('workspace-forbidden')
    expect(screen.queryByTestId('quick-look')).not.toBeInTheDocument()
  })

  it('does not take over the page for a server error: with nothing listed the explorer offers Retry, and Retry recovers', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(500))
    documentsApi.getDocuments.mockResolvedValue({ documents: [], pagination: { next_page_token: '' } })
    const { user } = await mount()
    expect(await screen.findByRole('region', { name: 'File explorer' })).toBeInTheDocument()
    expect(screen.queryByTestId('workspace-forbidden')).not.toBeInTheDocument()
    expect(screen.queryByTestId('workspace-not-found')).not.toBeInTheDocument()
    // The error state replaces the empty list (never "This folder is empty"), once the retries are spent.
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.queryByText(/this folder is empty/i)).not.toBeInTheDocument()
    expect(workspacesApi.getWorkspace).toHaveBeenCalledTimes(3)

    // The server is back: Retry reads the workspace again, and the page has its name.
    workspacesApi.getWorkspace.mockResolvedValue(WORKSPACE)
    await user.click(retry)
    expect(await screen.findByRole('heading', { level: 1, name: 'Contracts' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument())
  })

  it('keeps the files listed when only the workspace read failed with a server error (no list-wide error state)', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(500))
    await mount()
    const card = await screen.findByRole('region', { name: 'File explorer' })
    expect(await within(card).findByRole('row', { name: /plan\.pdf/ })).toBeInTheDocument()
    expect(screen.queryByTestId('workspace-forbidden')).not.toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('has no axe violations, in the three modes and with the copy in Arabic', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(404))
    for (const mode of AXE_MODES) {
      const { container, unmount } = await mount('/workspaces/ws-1', mode)
      await screen.findByTestId('workspace-not-found')
      await expectNoAxeViolations(container)
      unmount()
    }
    if (!i18n.hasResourceBundle('ar', 'common')) i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => {
      await i18n.changeLanguage('ar')
    })
    try {
      const { unmount } = await mount()
      expect(await screen.findByRole('heading', { name: 'مساحة العمل غير موجودة' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'العودة إلى مساحات العمل' })).toBeInTheDocument()
      unmount()
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    }
  })

  it('exports the failure classifier the explorer shares', () => {
    expect(workspaceFailureKind({ response: { status: 403 } })).toBe('forbidden')
    expect(WorkspaceUnavailable).toBeTypeOf('function')
  })
})

describe('the page', () => {
  it('is the workspace header above the explorer card', async () => {
    await mount()
    const title = await screen.findByRole('heading', { level: 1, name: 'Contracts' })
    const card = await screen.findByRole('region', { name: 'File explorer' })
    expect(title.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(await within(card).findByRole('row', { name: /plan\.pdf/ })).toBeInTheDocument()
  })

  it('has exactly one Upload (the header\'s) and one New-note hint (the provider\'s)', async () => {
    await mount()
    await screen.findByRole('region', { name: 'File explorer' })
    await screen.findByRole('heading', { level: 1, name: 'Contracts' })
    expect(screen.getAllByTestId('open-upload')).toHaveLength(1)
    expect(document.querySelectorAll('#new-note-hint')).toHaveLength(1)
    expect(screen.getAllByTestId('open-upload')[0].closest('[data-testid="page-layout"]')).not.toBeNull()
  })

  it('fills the shell and keeps the card 640px high from 901px up', async () => {
    await mount()
    const layout = (await screen.findByRole('region', { name: 'File explorer' })).closest('[data-testid="page-layout"]')
    expect(layout).toHaveClass('flex-1', 'min-h-0', 'min-[901px]:min-h-[640px]')
    // Below 901px the card is as tall as its contents and the frame scrolls.
    expect(layout).toHaveClass('max-[900px]:flex-none')
  })

  // jsdom has no layout, so what is pinned here is the contract that makes the real one work (the
  // list scrolling inside its card is checked in Chromium by journey 60). The shell's own padded
  // wrapper has no `min-h-0`, so a page inside it is as tall as its content: the card grows to
  // every row and the status bar ends up far below the fold. A flush page gets `main` itself, and
  // frames itself: the padding the wrapper would give, and the one box that scrolls.
  it('is its own frame: a height-locked box with the shell\'s padding that scrolls', async () => {
    await mount()
    const layout = (await screen.findByRole('region', { name: 'File explorer' })).closest('[data-testid="page-layout"]')
    const frame = layout?.parentElement
    expect(frame).toHaveClass('flex', 'min-h-0', 'flex-1', 'flex-col', 'overflow-y-auto', 'p-4', 'shell:p-6')
  })

  it('frames the unavailable page the same way, so its message centres in the content area', async () => {
    workspacesApi.getWorkspace.mockRejectedValue(failure(404))
    await mount()
    const frame = (await screen.findByTestId('workspace-not-found')).closest('.overflow-y-auto')
    expect(frame).toHaveClass('flex', 'min-h-0', 'flex-1', 'flex-col', 'p-4', 'shell:p-6')
  })

  it('shows no Quick look until a document is asked for', async () => {
    await mount()
    await screen.findByRole('region', { name: 'File explorer' })
    expect(screen.queryByTestId('quick-look')).not.toBeInTheDocument()
    expect(viewer.last).toMatchObject({ open: false, documentId: null, workspaceId: 'ws-1' })
  })
})

describe('Quick look', () => {
  it('opens on ?doc= with that document and this workspace', async () => {
    await mount('/workspaces/ws-1?doc=d1')
    const dialog = await screen.findByTestId('quick-look')
    expect(dialog).toHaveAttribute('data-document', 'd1')
    expect(dialog).toHaveAttribute('data-workspace', 'ws-1')
    // ...over the explorer, which is still there.
    expect(screen.getByRole('region', { name: 'File explorer', hidden: true })).toBeInTheDocument()
  })

  it('closing it drops the doc from the URL and keeps the rest of the search', async () => {
    const view = await mount('/workspaces/ws-1?doc=d1&folder=f9&q=plan')
    await screen.findByTestId('quick-look')
    act(() => viewer.last!.onOpenChange(false))
    await waitFor(() => expect(screen.queryByTestId('quick-look')).not.toBeInTheDocument())
    expect(searchOf(view.router).doc).toBeUndefined()
    expect(searchOf(view.router)).toMatchObject({ folder: 'f9', q: 'plan' })
  })

  it('opens when the URL gains a doc afterwards (Space on a row, a link, Forward)', async () => {
    const view = await mount()
    await screen.findByRole('region', { name: 'File explorer' })
    act(() => view.router.history.push('/workspaces/ws-1?doc=d1'))
    expect(await screen.findByTestId('quick-look')).toHaveAttribute('data-document', 'd1')
  })
})
