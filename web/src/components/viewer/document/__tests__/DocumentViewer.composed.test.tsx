// The composed viewer with its REAL inspector panels (final review C-M-15): DocumentViewer.test stubs
// every tab, which is how a panel's state carried from one document to the next (C-M-2) went unseen.
// Here the panels are the real ones over a mocked backend (a catch-all answers 404 for anything a
// panel reads that a test does not serve), and these behaviours of the composition are pinned:
//   - every "show tab" request shows a hidden inspector (C-I-1): the title-row badges, a link that
//     names a tab, entering Redaction mode; stacked, the inspector is scrolled into view;
//   - the header names the document's own workspace (C-M-13);
//   - pending redaction regions are not dropped without a question when the viewer is left (C-I-2 /
//     B-I3), on the full page and in Quick look (its Close, Escape and a click outside).
// The draft is a stand-in with a set number of regions, so these tests do not depend on how
// regions get drawn (the band's tools are capability-gated).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, unknown>) => createElement('div', { 'data-testid': 'pdf-page', 'data-page': p.pageNumber }),
  }
})
vi.mock('@/lib/pdfWorker', () => ({}))
vi.mock('@/lib/useYDoc', () => ({ useYDoc: () => null }))
vi.mock('@/lib/graphql', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/graphql')>()),
  runPersistedQuery: vi.fn(async () => ({ data: { document: null } })),
}))
// jsdom has no layout: the viewer's width is set here (1440 wide, 800 stacked).
const layout = vi.hoisted(() => ({ width: 1440 }))
vi.mock('../ViewerLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ViewerLayout')>()),
  useElementWidth: () => layout.width,
}))
// The draft, with as many pending regions as a test says.
const pendingRegions = vi.hoisted(() => ({ n: 0, cleared: 0 }))
vi.mock('../useRedactionDraft', async (importOriginal) => {
  const real = await importOriginal<typeof import('../useRedactionDraft')>()
  const drafts = new Map<number, ReturnType<typeof real.useRedactionDraft>>()
  const draftOf = (n: number) => {
    if (!drafts.has(n)) {
      drafts.set(n, {
        regions: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, page: 1, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, source: 'draw' as const })),
        add: () => {},
        addMany: () => {},
        remove: () => {},
        removeMany: () => {},
        restore: () => {},
        clear: () => {
          pendingRegions.cleared++
        },
      })
    }
    return drafts.get(n)!
  }
  return { ...real, useRedactionDraft: () => draftOf(pendingRegions.n) }
})

import { pdfjs } from 'react-pdf'
import { DocumentViewerModal } from '@/components/documents/DocumentViewerModal'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { fixtures } from '@/test/mocks/handlers'
import { server } from '@/test/mocks/server'
import type { Document } from '@/types/api'

import { DocumentViewer } from '../DocumentViewer'
import { parseViewerSearch } from '../viewerSearch'
import { fakePdf } from './pdfFakes'
import { makeDoc } from './viewerTestUtils'

const API = '*/api/v1'
const TITLE = 'Master Services Agreement.pdf'

function serve(docs: Document[] = [makeDoc()]) {
  server.use(http.all(`${API}/*`, () => HttpResponse.json({}, { status: 404 })))
  for (const d of docs) {
    server.use(
      http.get(`${API}/documents/${d.id}`, () => HttpResponse.json(d)),
      http.get(`${API}/storage/downloads/${d.id}/${d.current_version_id}`, () => HttpResponse.json({ url: 'https://s/signed', expires_at: '' })),
      http.get(`${API}/documents/${d.id}/versions/${d.current_version_id}/wm/status`, () => HttpResponse.json({ status: 'none', page_count: 0 })),
      http.get(`${API}/documents/${d.id}/comments`, () => HttpResponse.json([])),
    )
  }
  server.use(
    http.get(`${API}/workspaces/ws-1`, () => HttpResponse.json({ id: 'ws-1', name: 'Contracts' })),
    http.get(`${API}/workspaces/ws-2`, () => HttpResponse.json({ id: 'ws-2', name: 'Finance' })),
  )
}

function providers(app: ReactNode) {
  // A real cache time: a document already read stays cached, as in the app (C-M-2 needs it).
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>{app}</ThemeProvider>
    </QueryClientProvider>,
  )
}

/** The document route as the app has it, over a workspace page; `ui` is that page's body (Quick look). */
function renderApp(url: string, workspaceBody: ReactNode = <p>Workspace</p>) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const workspace = createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId', component: () => <>{workspaceBody}</> })
  const document = createRoute({
    getParentRoute: () => root,
    path: '/workspaces/$workspaceId/documents/$documentId',
    validateSearch: parseViewerSearch,
    component: function Page() {
      const { documentId, workspaceId } = document.useParams()
      return <DocumentViewer documentId={documentId} workspaceId={workspaceId} />
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([workspace, document]),
    history: createMemoryHistory({ initialEntries: [url] }),
  })
  return { ...providers(<RouterProvider router={router} />), router }
}

const inspector = () => screen.queryByRole('complementary', { name: 'Document information' })

// jsdom has no scrollIntoView: what was scrolled into view is recorded instead.
let scrolled: Element[] = []
const realScrollIntoView = Element.prototype.scrollIntoView
const WORKFLOW = { id: 'wi-1', definition_id: 'wf-1', definition_name: 'Contract review', status: 'running', current_step: 0, started_at: '' }

beforeEach(() => {
  scrolled = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  layout.width = 1440
  pendingRegions.n = 0
  pendingRegions.cleared = 0
  vi.mocked(pdfjs.getDocument).mockReturnValue({ promise: Promise.resolve(fakePdf(4)), destroy: vi.fn() } as never)
  useAuthStore.setState({ user: { ...fixtures.user, role: 'owner' }, tenantId: fixtures.tenantId })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  Element.prototype.scrollIntoView = realScrollIntoView
  useAuthStore.setState({ user: null, tenantId: null })
  useUIStore.getState().setViewerPrefs({ zoom: 100, thumbs: true, inspector: true })
  vi.restoreAllMocks()
})

describe('the composed viewer: showing a tab shows the inspector (C-I-1)', () => {
  it('a title-row badge brings a hidden inspector back on its tab, with the real panel', async () => {
    const user = userEvent.setup()
    useUIStore.getState().setViewerPrefs({ inspector: false })
    serve([makeDoc({ workflow_instance: WORKFLOW } as Partial<Document>)])
    renderApp('/workspaces/ws-1/documents/d1')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    expect(inspector()).not.toBeInTheDocument()

    await user.click(screen.getByTestId('badge-link-workflow'))
    await waitFor(() => expect(inspector()).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: 'Workflow' })).toHaveAttribute('aria-selected', 'true')
    expect(within(inspector()!).getByTestId('workflow-tab')).toBeInTheDocument()
  })

  it('a link that names a tab ("Ask about this file") shows a hidden inspector on it', async () => {
    useUIStore.getState().setViewerPrefs({ inspector: false })
    serve()
    renderApp('/workspaces/ws-1/documents/d1?tab=analysis')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await waitFor(() => expect(inspector()).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: 'Analysis' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('analysis-ask')).toBeInTheDocument()
  })

  it('a ?mode=redact link shows a hidden inspector on Compliance, where the queue is', async () => {
    useUIStore.getState().setViewerPrefs({ inspector: false })
    serve()
    renderApp('/workspaces/ws-1/documents/d1?mode=redact')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await waitFor(() => expect(inspector()).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
  })

  it('entering Redaction mode from the toolbar shows a hidden inspector on Compliance', async () => {
    const user = userEvent.setup()
    useUIStore.getState().setViewerPrefs({ inspector: false })
    serve()
    renderApp('/workspaces/ws-1/documents/d1')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByRole('button', { name: 'Redaction' }))
    await waitFor(() => expect(inspector()).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
  })

  it('stacked under the page (900px and below), a badge scrolls the inspector into view', async () => {
    const user = userEvent.setup()
    layout.width = 800
    serve([makeDoc({ workflow_instance: WORKFLOW } as Partial<Document>)])
    renderApp('/workspaces/ws-1/documents/d1')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByTestId('badge-link-workflow'))
    await waitFor(() => expect(scrolled).toContain(inspector()))
  })

  it('beside the page, a badge does not scroll the inspector', async () => {
    const user = userEvent.setup()
    serve([makeDoc({ workflow_instance: WORKFLOW } as Partial<Document>)])
    renderApp('/workspaces/ws-1/documents/d1')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByTestId('badge-link-workflow'))
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Workflow' })).toHaveAttribute('aria-selected', 'true'))
    expect(scrolled).not.toContain(inspector())
  })
})

describe('the composed viewer: documents and workspaces', () => {
  it("moving to another cached document in place starts the panels afresh: an unsent comment stays with its document (C-M-2)", async () => {
    const user = userEvent.setup()
    serve([makeDoc(), makeDoc({ id: 'd2', title: 'Second scan.pdf', current_version_id: 'v2' })])
    const { router } = renderApp('/workspaces/ws-1/documents/d2?tab=activity')
    await screen.findByRole('heading', { level: 1, name: 'Second scan.pdf' })
    act(() => {
      void router.navigate({ to: '/workspaces/$workspaceId/documents/$documentId', params: { workspaceId: 'ws-1', documentId: 'd1' }, search: { tab: 'activity' } })
    })
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.type(await screen.findByTestId('new-comment-input'), 'For the agreement only')

    // d2 is cached: the route keeps the viewer mounted, with no skeleton in between.
    act(() => {
      void router.navigate({ to: '/workspaces/$workspaceId/documents/$documentId', params: { workspaceId: 'ws-1', documentId: 'd2' }, search: { tab: 'activity' } })
    })
    await screen.findByRole('heading', { level: 1, name: 'Second scan.pdf' })
    expect(await screen.findByTestId('new-comment-input')).toHaveValue('')
  })

  it("names and links the document's own workspace, not the one in the address bar (C-M-13)", async () => {
    serve([makeDoc({ workspace_id: 'ws-2', folder_id: 'f-9' })])
    renderApp('/workspaces/ws-1/documents/d1')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    expect(screen.getByRole('link', { name: 'Close document' })).toHaveAttribute('href', '/workspaces/ws-2?folder=f-9')
    // The meta line's link (and the Overview's Workspace row) name it and go there.
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Finance' }).length).toBeGreaterThan(0))
    for (const link of screen.getAllByRole('link', { name: 'Finance' })) expect(link).toHaveAttribute('href', '/workspaces/ws-2')
  })
})

describe('the composed viewer: leaving with pending redactions (C-I-2 / B-I3)', () => {
  it('full page: Close asks before the regions go, and Cancel stays on the document', async () => {
    const user = userEvent.setup()
    pendingRegions.n = 3
    serve()
    const { router } = renderApp('/workspaces/ws-1/documents/d1?mode=redact&tab=compliance')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByRole('link', { name: 'Close document' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Discard 3 pending redactions?' })
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/workspaces/ws-1/documents/d1')
    expect(pendingRegions.cleared).toBe(0)

    await user.click(screen.getByRole('link', { name: 'Close document' }))
    await user.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workspaces/ws-1'))
    expect(pendingRegions.cleared).toBe(1)
  })

  it('full page: turning a page or a tab is not leaving', async () => {
    const user = userEvent.setup()
    pendingRegions.n = 3
    serve()
    const { router } = renderApp('/workspaces/ws-1/documents/d1?mode=redact&tab=compliance')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByRole('tab', { name: 'Overview' }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: 'overview' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  describe('in Quick look', () => {
    async function openQuickLook() {
      const user = userEvent.setup()
      const onOpenChange = vi.fn()
      pendingRegions.n = 2
      serve()
      renderApp('/workspaces/ws-1', <DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
      await screen.findByTestId('document-viewer-modal-title')
      await user.click(screen.getByRole('button', { name: 'Redaction' }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Redaction' })).toHaveAttribute('aria-pressed', 'true'))
      return { user, onOpenChange }
    }

    it('Close asks; Cancel keeps the dialog and the regions, Discard closes it', async () => {
      const { user, onOpenChange } = await openQuickLook()
      await user.click(screen.getByTestId('document-viewer-modal-close'))
      const confirm = await screen.findByRole('alertdialog', { name: 'Discard 2 pending redactions?' })
      await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(onOpenChange).not.toHaveBeenCalled()

      await user.click(screen.getByTestId('document-viewer-modal-close'))
      await user.click(await screen.findByRole('button', { name: 'Discard' }))
      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(pendingRegions.cleared).toBe(1)
    })

    it('Escape asks instead of closing the dialog', async () => {
      const { user, onOpenChange } = await openQuickLook()
      act(() => screen.getByRole('region', { name: 'Page 1 of 4' }).focus())
      await user.keyboard('{Escape}')
      expect(await screen.findByRole('alertdialog', { name: 'Discard 2 pending redactions?' })).toBeInTheDocument()
      expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('a click outside asks instead of closing the dialog', async () => {
      const { onOpenChange } = await openQuickLook()
      // Radix reads a pointer-down outside the content as "interact outside".
      fireEvent.pointerDown(document.body)
      expect(await screen.findByRole('alertdialog', { name: 'Discard 2 pending redactions?' })).toBeInTheDocument()
      expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('with nothing pending, Escape closes it at once', async () => {
      const user = userEvent.setup()
      const onOpenChange = vi.fn()
      serve()
      renderApp('/workspaces/ws-1', <DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
      await screen.findByTestId('document-viewer-modal-title')
      act(() => screen.getByRole('region', { name: 'Page 1 of 4' }).focus())
      await user.keyboard('{Escape}')
      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(onOpenChange).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })
})
