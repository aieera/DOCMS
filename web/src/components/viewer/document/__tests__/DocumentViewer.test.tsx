// The composed viewer (Task 14): the document route's whole page. It loads the document itself,
// shows the skeleton, the error pages, then the header, banners, toolbar, canvas, thumbnails and
// inspector, with the page, mode and tab from the link. The parts have their own tests; this one
// pins how they are put together: one GraphQL aggregate per open, the link's page kept inside the
// document, the modes the type has, the order of the regions, the find bar's Escape and focus, and
// the redaction burn lock around every type of document.
import { act, render, screen, waitFor, within } from '@testing-library/react'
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
import { http, HttpResponse, delay } from 'msw'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced by a
// four-page fake whose pages have text, so find has something to read.
vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, unknown>) => createElement('div', { 'data-testid': 'pdf-page', 'data-page': p.pageNumber }),
  }
})
vi.mock('@/lib/pdfWorker', () => ({}))
// Drawn redaction (BB-410, DEF-14) is off in the catalogue; this file tests it switched on.
// `can` and `Capable` are replaced together (PF-32).
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => cap === 'viewer.drawnRedaction' || actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
// What stops a burn (B-I1): here nothing (no record, no WORM lock, no compliance hold).
vi.mock('@/api/records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/records')>()),
  getRecordForDocument: vi.fn(async () => null),
}))
vi.mock('@/api/integrity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/integrity')>()),
  getWormStatus: vi.fn(async () => ({ locked: false, worm_retain_until: null })),
}))
vi.mock('@/api/holds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/holds')>()),
  listActiveHolds: vi.fn(async () => []),
}))
// No socket: presence has nobody to show.
vi.mock('@/lib/useYDoc', () => ({ useYDoc: vi.fn(() => null) }))
// The GraphQL aggregate goes out through fetch, which jsdom cannot send to a relative URL: count it here.
const gql = vi.hoisted(() => ({ detailCalls: 0 }))
vi.mock('@/lib/graphql', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/graphql')>()),
  runPersistedQuery: vi.fn(async (op: { name: string }) => {
    if (op.name === 'DocumentDetail') gql.detailCalls++
    return { data: { document: null } }
  }),
}))
// The inspector's panels are tested on their own; stubs keep them off the network. The Compliance
// tab is the real one (it reads the redaction burn lock), with its hosted parts stubbed.
vi.mock('../tabs/OverviewTab', () => ({ OverviewTab: () => <p>Overview body</p> }))
vi.mock('../tabs/AnalysisTab', () => ({ AnalysisTab: () => <p>Analysis body</p> }))
vi.mock('../tabs/ActivityTab', () => ({ ActivityTab: () => <p>Activity body</p> }))
vi.mock('../tabs/KeptTabs', () => ({
  EntitiesTab: () => <p>Entities body</p>,
  RelationshipsTab: () => <p>Relationships body</p>,
  WorkflowKeptTab: () => <p>Workflow body</p>,
  SignaturesTab: () => <p>Signatures body</p>,
}))
vi.mock('@/components/documents/RetentionExemptToggle', () => ({ RetentionExemptToggle: () => null }))
vi.mock('@/components/records/RecordStatus', () => ({ RecordStatus: () => null }))
vi.mock('@/components/records/IntegrityStatus', () => ({ IntegrityStatus: () => null }))
vi.mock('@/components/intelligence/CompliancePanel', () => ({ CompliancePanel: () => null }))
vi.mock('@/components/intelligence/RedactionReviewPanel', () => ({
  RedactionReviewPanel: () => <p>Redaction queue</p>,
}))
// The picture and video layers fetch their bytes through the client; the canvas around them is what
// this file reads.
vi.mock('@/components/viewer/ImageAnnotationLayer', () => ({ ImageAnnotationLayer: () => <p>Image layer</p> }))
vi.mock('@/components/viewer/VideoAnnotationLayer', () => ({ VideoAnnotationLayer: () => <p>Video layer</p> }))

import { pdfjs } from 'react-pdf'
import { useYDoc } from '@/lib/useYDoc'
import { ThemeProvider } from '@/components/layout/theme-provider'
import { toast } from 'sonner'
import { server } from '@/test/mocks/server'
import { useAuthStore } from '@/store/authStore'
import { useUIStore } from '@/store/uiStore'
import { fixtures } from '@/test/mocks/handlers'
import { Route as DocumentRoute } from '@/routes/_authenticated/workspaces/$workspaceId/documents/$documentId'
import { DocumentViewerModal } from '@/components/documents/DocumentViewerModal'
import { notify } from '@/lib/notify'
import { DocumentViewer } from '../DocumentViewer'
import { parseViewerSearch } from '../viewerSearch'
import type { Document } from '@/types/api'
import { makeDoc } from './viewerTestUtils'
import { fakePage } from './pdfFakes'

const API = '*/api/v1'

function textPdf(numPages: number) {
  const page = {
    ...fakePage(),
    getTextContent: async () => ({ items: [{ str: 'Master Services Agreement', hasEOL: true }] }),
  }
  return { numPages, getPage: vi.fn(async () => page) }
}

function loadsPdf(numPages = 4) {
  vi.mocked(pdfjs.getDocument).mockReturnValue({ promise: Promise.resolve(textPdf(numPages)), destroy: vi.fn() } as never)
}

/** The backend this viewer reads, with `doc` as GET /documents/d1; anything else answers 404. */
type Resolver = () => Response | Promise<Response>

function serve(doc: Document | Resolver = makeDoc()) {
  // Registered first, so every handler below wins over it: nothing leaves the test.
  server.use(http.all(`${API}/*`, () => HttpResponse.json({}, { status: 404 })))
  server.use(
    http.get(`${API}/documents/d1`, typeof doc === 'function' ? doc : () => HttpResponse.json(doc)),
    http.get(`${API}/workspaces/ws-1`, () => HttpResponse.json({ id: 'ws-1', name: 'Contracts' })),
    http.get(`${API}/storage/downloads/d1/v1`, () => HttpResponse.json({ url: 'https://s/signed', expires_at: '' })),
    http.get(`${API}/documents/d1/versions/v1/wm/status`, () =>
      HttpResponse.json({ status: 'none', page_count: 0, watermark_enabled: false }),
    ),
    http.get(`${API}/documents/d1/versions/v1/ocr`, () =>
      HttpResponse.json({ status: 'completed', total_pages: 4, avg_confidence: 0.9, pages: [] }),
    ),
  )
}

// One OCR page whose words have boxes, so Redaction mode offers Find & redact and can mark "123-45-6789".
const SSN_TEXT = 'SSN 123-45-6789 on file'
function ocrWithWords(versionId: string) {
  const word = (start: number, end: number, x0: number) => ({ start, end, x0, y0: 90, x1: x0 + 60, y1: 102 })
  return {
    status: 'completed',
    total_pages: 1,
    avg_confidence: 0.9,
    pages: [
      {
        id: `o-${versionId}`,
        version_id: versionId,
        page_number: 1,
        text_content: SSN_TEXT,
        confidence: 1,
        bounding_boxes: [],
        word_boxes: { page_width: 612, page_height: 792, words: [word(0, 3, 72), word(4, 15, 140), word(16, 18, 210), word(19, 23, 240)] },
        created_at: '2026-01-05T09:00:00Z',
      },
    ],
  }
}

/** A second document, `d2` (version `v2`), for Quick look moving from one document to another. */
function serveSecond(onRedact: () => void) {
  server.use(
    http.get(`${API}/documents/d2`, () =>
      HttpResponse.json(makeDoc({ id: 'd2', title: 'Second scan.pdf', current_version_id: 'v2' })),
    ),
    http.get(`${API}/storage/downloads/d2/v2`, () => HttpResponse.json({ url: 'https://s/signed-2', expires_at: '' })),
    http.get(`${API}/documents/d2/versions/v2/wm/status`, () => HttpResponse.json({ status: 'none', page_count: 0 })),
    http.get(`${API}/documents/d2/versions/v2/ocr`, () => HttpResponse.json(ocrWithWords('v2'))),
    http.post(`${API}/documents/d2/redact`, () => {
      onRedact()
      return HttpResponse.json({ status: 'queued' }, { status: 202 })
    }),
  )
}

/** `app` (a RouterProvider) under the app's providers. */
function providers(app: ReactNode) {
  const client = new QueryClient({
    // retryDelay 0: the document query keeps its own retry rule, without the back-off wait.
    defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>{app}</ThemeProvider>
    </QueryClientProvider>,
  )
}

/** `ui` as the workspace page (Quick look is a dialog over it). */
function renderOverWorkspace(ui: ReactNode) {
  const root = createRootRoute({ component: () => <Outlet /> })
  const workspace = createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId', component: () => ui })
  const router = createRouter({
    routeTree: root.addChildren([workspace]),
    history: createMemoryHistory({ initialEntries: ['/workspaces/ws-1'] }),
  })
  return providers(<RouterProvider router={router} />)
}

function renderViewer(url = '/workspaces/ws-1/documents/d1') {
  const root = createRootRoute({ component: () => <Outlet /> })
  const workspace = createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId', component: () => <p>Workspace</p> })
  const document = createRoute({
    getParentRoute: () => root,
    path: '/workspaces/$workspaceId/documents/$documentId',
    validateSearch: parseViewerSearch,
    component: function Page() {
      const { documentId, workspaceId } = document.useParams()
      return <DocumentViewer documentId={documentId} workspaceId={workspaceId} />
    },
  })
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createRouter({ routeTree: root.addChildren([workspace, document]), history })
  return { ...providers(<RouterProvider router={router} />), router, history }
}

const TITLE = 'Master Services Agreement.pdf'

beforeEach(() => {
  gql.detailCalls = 0
  vi.mocked(useYDoc).mockClear()
  vi.mocked(pdfjs.getDocument).mockReset()
  loadsPdf(4)
  useAuthStore.setState({ user: { ...fixtures.user, role: 'owner' }, tenantId: fixtures.tenantId })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  useAuthStore.setState({ user: null, tenantId: null })
  // The panels are the user's preferences (persisted store): each test starts with both open.
  useUIStore.getState().setViewerPrefs({ zoom: 100, thumbs: true, inspector: true })
  vi.restoreAllMocks()
})

describe('the document route', () => {
  it('parses its search with the viewer parser and renders in the bare shell', () => {
    expect(DocumentRoute.options.validateSearch).toBe(parseViewerSearch)
    expect(DocumentRoute.options.staticData).toEqual({ shell: 'bare' })
  })
})

describe('<DocumentViewer>', () => {
  it('is busy while the document loads, then shows it, with one GraphQL aggregate', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    serve(async () => {
      await held
      return HttpResponse.json(makeDoc())
    })
    renderViewer()

    expect(await screen.findByTestId('viewer-root')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('viewer-skeleton')).toBeInTheDocument()
    act(() => release())

    expect(await screen.findByRole('heading', { level: 1, name: TITLE })).toBeInTheDocument()
    expect(screen.getByTestId('viewer-root')).not.toHaveAttribute('aria-busy')
    await waitFor(() => expect(gql.detailCalls).toBe(1))
  })

  it('says the document is not there (404), with the way back, and opens no presence socket', async () => {
    serve(() => HttpResponse.json({ error: 'not found' }, { status: 404 }))
    renderViewer()
    expect(await screen.findByRole('heading', { level: 1, name: 'Document not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to workspace' })).toHaveAttribute('href', '/workspaces/ws-1')
    expect(vi.mocked(useYDoc)).not.toHaveBeenCalledWith('d1')
  })

  it('joins the presence room once the document has loaded', async () => {
    serve()
    renderViewer()
    await screen.findByRole('heading', { level: 1, name: TITLE })
    expect(vi.mocked(useYDoc)).toHaveBeenCalledWith('d1')
  })

  it("says the user may not see it (403), with the way back", async () => {
    serve(() => HttpResponse.json({ error: 'forbidden' }, { status: 403 }))
    renderViewer()
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to this document" })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to workspace' })).toBeInTheDocument()
  })

  it('offers Retry for a failure that may pass (503), and Retry loads it', async () => {
    let fail = true
    serve(() => (fail ? HttpResponse.json({}, { status: 503 }) : HttpResponse.json(makeDoc())))
    renderViewer()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    fail = false
    await userEvent.setup().click(retry)
    expect(await screen.findByRole('heading', { level: 1, name: TITLE })).toBeInTheDocument()
  })

  it('clamps ?page= past the end once the page count is known, in place', async () => {
    serve()
    const { router, history } = renderViewer('/workspaces/ws-1/documents/d1?page=9')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await waitFor(() => expect(router.state.location.search).toMatchObject({ page: 4 }))
    expect(history.length).toBe(1)
    expect(screen.getAllByText('Page 4 of 4').length).toBeGreaterThan(0)
  })

  it('opens ?page=0 on page 1', async () => {
    serve()
    renderViewer('/workspaces/ws-1/documents/d1?page=0')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await waitFor(() => expect(screen.getAllByText('Page 1 of 4').length).toBeGreaterThan(0))
  })

  it('shows the preview when the link asks for a mode the type has not (?mode=redact on a video)', async () => {
    serve(makeDoc({ title: 'Walkthrough.mp4', mime_type: 'video/mp4' }))
    renderViewer('/workspaces/ws-1/documents/d1?mode=redact')
    await screen.findByRole('heading', { level: 1, name: 'Walkthrough.mp4' })
    // A video has only the preview, so there is no mode control (deviation 23), no redaction band,
    // and the inspector stays on Overview.
    expect(screen.queryByRole('group', { name: 'View mode' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Redaction' })).not.toBeInTheDocument()
    expect(screen.queryByText('Redaction mode.')).not.toBeInTheDocument()
    // The player waits for the signed URL it streams from (A-I4).
    expect(await screen.findByText('Video layer')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
  })

  it('opens the tab the link names', async () => {
    serve()
    renderViewer('/workspaces/ws-1/documents/d1?tab=analysis')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    expect(screen.getByRole('tab', { name: 'Analysis' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Analysis body')).toBeInTheDocument()
  })

  it('lands ?mode=redact without a tab on the Compliance tab (PF-10), and keeps it on leaving the mode', async () => {
    const user = userEvent.setup()
    serve()
    const { router, history } = renderViewer('/workspaces/ws-1/documents/d1?mode=redact')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    expect(screen.getByRole('button', { name: 'Redaction' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Redaction mode.')).toBeInTheDocument()
    await waitFor(() => expect(router.state.location.search).toMatchObject({ mode: 'redact', tab: 'compliance' }))
    expect(history.length).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Preview' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Preview' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Redaction mode.')).not.toBeInTheDocument()
  })

  it('renders the Compliance tab in Redaction mode for an image: the burn lock is not PDF-only', async () => {
    serve(makeDoc({ title: 'Scan.png', mime_type: 'image/png' }))
    renderViewer('/workspaces/ws-1/documents/d1?mode=redact&tab=compliance')
    await screen.findByRole('heading', { level: 1, name: 'Scan.png' })
    expect(screen.getByRole('tab', { name: 'Compliance' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Redaction queue')).toBeInTheDocument()
    // The band says the mode (and carries the burn notices) for every type.
    expect(screen.getByText('Redaction mode.')).toBeInTheDocument()
  })

  it('puts the thumbnails, the viewer section and the inspector in that order', async () => {
    serve()
    renderViewer()
    await screen.findByRole('heading', { level: 1, name: TITLE })
    const pages = await screen.findByRole('navigation', { name: 'Pages' })
    const section = screen.getByRole('region', { name: 'Document viewer' })
    const inspector = screen.getByRole('complementary', { name: 'Document information' })
    expect(pages.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(section.compareDocumentPosition(inspector) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(section).getByRole('group', { name: 'View mode' })).toBeInTheDocument()
    expect(screen.getByTestId('viewer-root')).toHaveAttribute('data-size', 'xl')
  })

  it('closes the find bar with Escape on its empty field and gives focus back to Find', async () => {
    const user = userEvent.setup()
    serve()
    renderViewer()
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByRole('button', { name: 'Find in document' }))
    const field = await screen.findByRole('searchbox', { name: 'Find in document' })
    await user.type(field, 'master')
    await user.keyboard('{Escape}') // clears the field
    expect(screen.getByTestId('find-bar')).toBeInTheDocument()
    await user.keyboard('{Escape}') // closes the bar
    await waitFor(() => expect(screen.queryByTestId('find-bar')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Find in document' })).toHaveFocus()
  })

  it('closes the find bar with Escape from one of its buttons too (the viewer keys)', async () => {
    const user = userEvent.setup()
    serve()
    renderViewer()
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await user.click(screen.getByRole('button', { name: 'Find in document' }))
    screen.getByRole('button', { name: 'Close find' }).focus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('find-bar')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Find in document' })).toHaveFocus()
  })

  it('gives focus back to the panel toggle when the inspector hides while holding it', async () => {
    const user = userEvent.setup()
    serve()
    renderViewer()
    await screen.findByRole('heading', { level: 1, name: TITLE })
    const toggle = () => screen.getByRole('button', { name: 'Document information panel' })
    screen.getByRole('tab', { name: 'Overview' }).focus()
    // The inspector hides while its tab holds focus (the preference set from elsewhere, another tab
    // of the app, say): focus goes to the toggle, not to <body>.
    act(() => useUIStore.getState().setViewerPrefs({ inspector: false }))
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument())
    expect(toggle()).toHaveFocus()
    expect(toggle()).toHaveAttribute('aria-pressed', 'false')

    // The toggle brings it back, and keeps focus.
    await user.click(toggle())
    expect(await screen.findByRole('complementary', { name: 'Document information' })).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-pressed', 'true')
    expect(toggle()).toHaveFocus()
  })

  it('gives focus back to Find & redact when its bar closes, from the field or its Close button', async () => {
    const user = userEvent.setup()
    serve()
    server.use(http.get(`${API}/documents/d1/versions/v1/ocr`, () => HttpResponse.json(ocrWithWords('v1'))))
    renderViewer('/workspaces/ws-1/documents/d1?mode=redact')
    await screen.findByRole('heading', { level: 1, name: TITLE })
    const findRedact = () => screen.getByRole('button', { name: 'Find & redact' })
    // Available once the page has been measured.
    await waitFor(() => expect(findRedact()).not.toHaveAttribute('aria-disabled'))

    await user.click(findRedact())
    expect(await screen.findByRole('searchbox', { name: 'Find in document' })).toHaveFocus()
    await user.keyboard('{Escape}') // the empty field closes the bar
    await waitFor(() => expect(screen.queryByTestId('find-bar')).not.toBeInTheDocument())
    expect(findRedact()).toHaveFocus()

    await user.click(findRedact())
    await user.click(await screen.findByRole('button', { name: 'Close find' }))
    await waitFor(() => expect(screen.queryByTestId('find-bar')).not.toBeInTheDocument())
    expect(findRedact()).toHaveFocus()
  })

  it('Quick look reused across documents: the draft says what it dropped, and the burn lock stays with its document', async () => {
    const user = userEvent.setup()
    const warning = vi.spyOn(notify, 'warning')
    let redacts = 0
    serve()
    server.use(http.get(`${API}/documents/d1/versions/v1/ocr`, () => HttpResponse.json(ocrWithWords('v1'))))
    serveSecond(() => redacts++)
    let show!: (id: string) => void
    function QuickLook() {
      const [id, setId] = useState('d1')
      show = setId
      return <DocumentViewerModal open onOpenChange={() => {}} documentId={id} workspaceId="ws-1" />
    }
    renderOverWorkspace(<QuickLook />)
    await screen.findByRole('heading', { level: 1, name: TITLE })
    const drawArea = () => screen.getByRole('button', { name: 'Draw area' })

    // Mark the number on d1: one region in the draft.
    const markOnce = async () => {
      await waitFor(() => expect(screen.getByRole('button', { name: 'Find & redact' })).not.toHaveAttribute('aria-disabled'))
      await user.click(screen.getByRole('button', { name: 'Find & redact' }))
      await user.type(await screen.findByRole('searchbox', { name: 'Find in document' }), '123-45-6789')
      const mark = await screen.findByRole('button', { name: 'Mark 1' })
      await waitFor(() => expect(mark).toBeEnabled())
      await user.click(mark)
      await waitFor(() => expect(screen.getByRole('button', { name: 'Apply 1 redaction' })).not.toHaveAttribute('aria-disabled'))
    }
    await user.click(screen.getByRole('button', { name: 'Redaction' }))
    await markOnce()

    // Another document in the same Quick look: the region is dropped, and said to be (not a silent remount).
    act(() => show('d2'))
    await screen.findByRole('heading', { level: 1, name: 'Second scan.pdf' })
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/1 pending redaction was discarded/))
    // The mode is the Quick look's, so d2 opens in Redaction mode too, with an empty draft.
    expect(screen.getByRole('button', { name: 'Apply 0 redactions' })).toHaveAttribute('aria-disabled', 'true')

    // Apply on d2: its burn takes the lock.
    await markOnce()
    await user.click(screen.getByRole('button', { name: 'Apply 1 redaction' }))
    const dialog = await screen.findByRole('dialog', { name: 'Apply 1 redaction' })
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(redacts).toBe(1))
    await waitFor(() => expect(drawArea()).toHaveAttribute('aria-disabled', 'true'))
    expect(drawArea()).toHaveAccessibleDescription('Another redaction is being applied')

    // Back to d1: the lock was d2's, so d1's tools are free (and nothing was dropped this time: the
    // region went out with the burn).
    warning.mockClear()
    act(() => show('d1'))
    await screen.findByRole('heading', { level: 1, name: TITLE })
    await waitFor(() => expect(drawArea()).not.toHaveAttribute('aria-disabled'))
    expect(warning).not.toHaveBeenCalledWith(expect.stringMatching(/discarded/))
  })

  it('reports a 403 itself: no "Access denied" toast on top of the page, and no retries (PF-15)', async () => {
    const toastError = vi.spyOn(toast, 'error')
    let calls = 0
    serve(async () => {
      calls++
      await delay(5)
      return HttpResponse.json({ error: 'forbidden' }, { status: 403 })
    })
    renderViewer()
    expect(await screen.findByText("You don't have access to this document")).toBeInTheDocument()
    expect(calls).toBe(1)
    expect(toastError).not.toHaveBeenCalledWith(expect.stringMatching(/Access denied/), expect.anything())
  })
})
