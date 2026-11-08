// Quick look (Task 14): the workspace's dialog over the explorer now holds the document viewer
// itself, embedded. The dialog keeps its ids and its hidden title (the document's name, localised
// fallback), the viewer's header carries the title, Open as full page and Close, and the viewer's
// breakpoints follow the dialog's width, not the window's.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { useState, type ReactElement } from 'react'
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
// The viewer measures its own box; jsdom has no layout, so the width is set here.
const layout = vi.hoisted(() => ({ width: 1440 }))
vi.mock('@/components/viewer/document/ViewerLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/viewer/document/ViewerLayout')>()),
  useElementWidth: () => layout.width,
}))
// The pane, spied: what the inspector asks of it (stacked or beside the page) is the behaviour read here.
vi.mock('@/components/ui/InspectorPane', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/ui/InspectorPane')>()
  return { ...real, InspectorPane: vi.fn(real.InspectorPane) }
})
vi.mock('@/components/viewer/document/tabs/OverviewTab', () => ({ OverviewTab: () => <p>Overview body</p> }))

import { pdfjs } from 'react-pdf'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { InspectorPane } from '@/components/ui/InspectorPane'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { useAuthStore } from '@/store/authStore'
import { fixtures } from '@/test/mocks/handlers'
import { server } from '@/test/mocks/server'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { fakePdf } from '@/components/viewer/document/__tests__/pdfFakes'
import { makeDoc } from '@/components/viewer/document/__tests__/viewerTestUtils'
import { DocumentViewerModal } from '../DocumentViewerModal'

const API = '*/api/v1'

function serve() {
  server.use(http.all(`${API}/*`, () => HttpResponse.json({}, { status: 404 })))
  server.use(
    http.get(`${API}/documents/d1`, () => HttpResponse.json(makeDoc())),
    http.get(`${API}/workspaces/ws-1`, () => HttpResponse.json({ id: 'ws-1', name: 'Contracts' })),
    http.get(`${API}/storage/downloads/d1/v1`, () => HttpResponse.json({ url: 'https://s/signed', expires_at: '' })),
    http.get(`${API}/documents/d1/versions/v1/wm/status`, () => HttpResponse.json({ status: 'none', page_count: 0 })),
    http.get(`${API}/documents/d1/versions/v1/ocr`, () => HttpResponse.json({ status: 'completed', total_pages: 4, pages: [] })),
  )
}

/** The modal over a workspace page, as the explorer mounts it. */
function renderOver(ui: ReactElement) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const workspace = createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId', component: () => ui })
  const document = createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId/documents/$documentId', component: () => <p>Full page</p> })
  const router = createRouter({
    routeTree: root.addChildren([workspace, document]),
    history: createMemoryHistory({ initialEntries: ['/workspaces/ws-1'] }),
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 } } })
  const result = render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>,
  )
  return { ...result, router }
}

beforeEach(() => {
  layout.width = 1440
  vi.mocked(pdfjs.getDocument).mockReturnValue({ promise: Promise.resolve(fakePdf(4)), destroy: vi.fn() } as never)
  vi.mocked(InspectorPane).mockClear()
  useAuthStore.setState({ user: fixtures.user, tenantId: fixtures.tenantId })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  serve()
})

afterEach(async () => {
  useAuthStore.setState({ user: null, tenantId: null })
  vi.restoreAllMocks()
  if (i18n.language !== 'en') await i18n.changeLanguage('en')
})

describe('<DocumentViewerModal>', () => {
  it('embeds the viewer: the title in its header, Close and Open as full page', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)

    expect(await screen.findByTestId('document-viewer-modal-title')).toHaveTextContent('Master Services Agreement.pdf')
    expect(screen.getByTestId('document-viewer-modal')).toBeInTheDocument()
    // One h1 inside the dialog (the hidden dialog title is not a second heading; the page behind is
    // hidden, so the dialog's outline is its own, C-M-12), and no Back link: the dialog is not a page.
    expect(screen.getByRole('heading', { level: 1, name: 'Master Services Agreement.pdf' })).toBe(
      screen.getByTestId('document-viewer-modal-title'),
    )
    expect(screen.queryByRole('link', { name: 'Back to Contracts' })).not.toBeInTheDocument()
    expect(screen.getByTestId('document-viewer-modal-expand')).toHaveAttribute('href', '/workspaces/ws-1/documents/d1')

    await user.click(screen.getByTestId('document-viewer-modal-close'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  // C-M-4: with the document cached, the first focusable control got focus (a badge, or Share, so
  // Enter opened the Share dialog); uncached, the skeleton's Close, which then went away. Focus goes
  // to the viewer's title (final re-review C-N-1): quiet like the dialog frame, but inside the
  // viewer, so its keys work at once.
  it("puts focus on the viewer's title when it opens, loaded or not", async () => {
    const user = userEvent.setup()
    let toggle!: () => void
    function Host() {
      const [open, setOpen] = useState(true)
      toggle = () => setOpen((o) => !o)
      return <DocumentViewerModal open={open} onOpenChange={setOpen} documentId="d1" workspaceId="ws-1" />
    }
    renderOver(<Host />)
    // Uncached: the dialog holds the focus while the skeleton shows, then the title takes it.
    await waitFor(() => expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement))
    const title = await screen.findByTestId('document-viewer-modal-title')
    await waitFor(() => expect(title).toHaveFocus())

    // Again, with the document cached: the header (Share first) is there as the dialog opens.
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    act(() => toggle())
    const again = await screen.findByTestId('document-viewer-modal-title')
    await waitFor(() => expect(again).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Share' })).not.toHaveFocus()
  })

  it('keeps the title out of the Tab order, and leaves the focus alone once the reader has moved it', async () => {
    const user = userEvent.setup()
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    const title = await screen.findByTestId('document-viewer-modal-title')
    expect(title).toHaveAttribute('tabindex', '-1')
    await waitFor(() => expect(title).toHaveFocus())
    await user.tab()
    expect(title).not.toHaveFocus()
    expect(screen.getByTestId('document-viewer-modal')).toContainElement(document.activeElement as HTMLElement)
  })

  // C-N-1: the dialog frame holds an ancestor of the viewer root, which its keys do not count as
  // "in the viewer"; the title is inside it. PageDown right after opening turns the page.
  it('answers the viewer keys right after it opens, with no click or Tab first', async () => {
    const user = userEvent.setup()
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    const title = await screen.findByTestId('document-viewer-modal-title')
    await waitFor(() => expect(title).toHaveFocus())
    expect(await screen.findByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()

    await user.keyboard('{PageDown}')
    expect(await screen.findByRole('region', { name: 'Page 2 of 4' })).toBeInTheDocument()
    await user.keyboard('{PageUp}')
    expect(await screen.findByRole('region', { name: 'Page 1 of 4' })).toBeInTheDocument()
  })

  // C-I-4: the link used to close Quick look as well, which queued a history Back that ran after the
  // link's push: the user landed back on the explorer. The route change is the whole of it.
  it('Open as full page goes to the document page, without closing the dialog itself on the way', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    const { router } = renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('document-viewer-modal-title')
    await user.click(screen.getByRole('tab', { name: 'Activity' }))
    await user.click(screen.getByTestId('document-viewer-modal-expand'))
    expect(await screen.findByText('Full page')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/workspaces/ws-1/documents/d1')
    // The reader's place comes along (C-M-1), and the Quick look entry is replaced, not stacked.
    expect(router.state.location.search).toEqual({ tab: 'activity' })
    expect(router.history.length).toBe(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it("names the dialog after the document, and describes it in the reader's language", async () => {
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByRole('dialog', { name: 'Master Services Agreement.pdf' })).toHaveAccessibleDescription(
      "The document's preview, details and actions.",
    )
  })

  it('falls back to a localised title before the document has loaded', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon)
    i18n.addResourceBundle('ar', 'documents', arDocuments)
    await i18n.changeLanguage('ar')
    server.use(http.get(`${API}/documents/d1`, () => new Promise<Response>(() => {})))
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByRole('dialog', { name: arDocuments.viewer.section })).toHaveAccessibleDescription(
      arDocuments.viewer.modal.description,
    )
  })

  it('stacks the inspector under the page when the dialog is narrow (800px)', async () => {
    layout.width = 800
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('document-viewer-modal-title')
    expect(screen.getByTestId('viewer-root')).toHaveAttribute('data-size', 'sm')
    const section = screen.getByRole('region', { name: 'Document viewer' })
    const inspector = screen.getByRole('complementary', { name: 'Document information' })
    expect(section.compareDocumentPosition(inspector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(InspectorPane).toHaveBeenLastCalledWith(expect.objectContaining({ stacked: true }), expect.anything())
  })

  it('keeps the inspector beside the page when the dialog is wide', async () => {
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('document-viewer-modal-title')
    expect(screen.getByTestId('viewer-root')).toHaveAttribute('data-size', 'xl')
    await waitFor(() => expect(InspectorPane).toHaveBeenLastCalledWith(expect.objectContaining({ stacked: false }), expect.anything()))
  })

  it('closes its find bar on Escape from a find button, and stays open itself (the innermost layer first)', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
    await screen.findByTestId('document-viewer-modal-title')
    await user.click(screen.getByRole('button', { name: 'Find in document' }))
    act(() => screen.getByRole('button', { name: 'Close find' }).focus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('find-bar')).not.toBeInTheDocument())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Find in document' })).toHaveFocus()

    // With nothing of the viewer's open, Escape is the dialog's. (From the page: the Find button's
    // tooltip, open while it has focus, would take the first Escape for itself.)
    act(() => screen.getByRole('region', { name: 'Page 1 of 4' }).focus())
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('can be closed while the document loads (no header yet)', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    server.use(http.get(`${API}/documents/d1`, () => new Promise<Response>(() => {})))
    renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByTestId('viewer-skeleton')).toBeInTheDocument()
    expect(screen.getByTestId('viewer-root')).toHaveAttribute('aria-busy', 'true')
    await user.click(screen.getByTestId('document-viewer-modal-close'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    [404, 'Document not found'],
    [403, "You don't have access to this document"],
  ])('on %s offers Close, not a way back that would lose the explorer behind', async (status, title) => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    server.use(http.get(`${API}/documents/d1`, () => HttpResponse.json({}, { status })))
    renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
    // The dialog's h1: the explorer's page behind it is hidden from assistive tech.
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Back to workspace' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close document' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('on a failure that may pass offers Retry and Close', async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    server.use(http.get(`${API}/documents/d1`, () => HttpResponse.json({}, { status: 503 })))
    renderOver(<DocumentViewerModal open onOpenChange={onOpenChange} documentId="d1" workspaceId="ws-1" />)
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close document' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('has no axe violations once loaded, in light, dark and RTL', async () => {
    for (const mode of AXE_MODES) {
      const r = renderOver(inMode(<DocumentViewerModal open onOpenChange={() => {}} documentId="d1" workspaceId="ws-1" />, mode))
      await screen.findByTestId('document-viewer-modal-title')
      // The dialog renders in a portal on <body>, outside the mode wrapper (src/test/axe.ts).
      await expectNoAxeViolations(screen.getByRole('dialog'))
      r.unmount()
    }
  }, 30_000)

  it('renders no viewer without a document id', async () => {
    renderOver(<DocumentViewerModal open onOpenChange={() => {}} documentId={null} workspaceId="ws-1" />)
    expect(await screen.findByTestId('document-viewer-modal')).toBeInTheDocument()
    expect(screen.queryByTestId('viewer-root')).not.toBeInTheDocument()
  })
})
