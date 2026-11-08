// Test helpers for the document viewer's parts (Task 4). A part reads everything from
// `useViewer()`, so a test renders it inside the real `ViewerProvider` with a context built the way
// `DocumentViewer` builds it (Task 14): same derivations, every function a mock.
//
//   renderInViewer  `ui` under a QueryClient, a memory router, a Radix DirectionProvider and the
//                   provider. The context is synchronous, so the UI is on screen when this returns.
//   makeDoc         a PDF draft `d1` in workspace `ws-1`, folder `f-1`, version `v1`.
//   PDF_CAPS        what the viewer offers for a PDF.
//
// The router is a context only (`RouterContextProvider`): `Link`, `useRouter` and `useCanGoBack`
// work, but no route is matched, so a part under test must not call `useSearch` or `useParams` —
// the view state arrives as `opts.state`, never from the URL. `window.scrollTo` is stubbed for the
// length of the test (jsdom does not implement it).

import { DirectionProvider } from '@radix-ui/react-direction'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import { onTestFinished, vi, type Mock } from 'vitest'

import type { Document } from '@/types/api'

import { deriveViewerAccess, ViewerProvider, type ViewerContextValue, type ViewerPresenceInfo } from '../ViewerContext'
import { typeCapsOf, type TypeCaps, type WatermarkInfo } from '../typeCaps'
import type { ViewerState } from '../useViewerState'
import { resolveCopy } from '../useWatermark'
import { parseViewerSearch, type ViewerCopy } from '../viewerSearch'

export const PDF_CAPS: TypeCaps = typeCapsOf('application/pdf')

/** A PDF draft the way the API sends it; pass what the test cares about. */
export function makeDoc(over: Partial<Document> = {}): Document {
  return {
    id: 'd1',
    tenant_id: 't-1',
    workspace_id: 'ws-1',
    folder_id: 'f-1',
    title: 'Master Services Agreement.pdf',
    lifecycle_state: 'draft',
    mime_type: 'application/pdf',
    total_size_bytes: 2_411_724,
    version_count: 1,
    tags: [],
    created_by: 'u-1',
    created_by_name: 'Sam Rivera',
    created_at: '2026-01-05T09:00:00Z',
    updated_at: '2026-01-06T09:00:00Z',
    has_thumbnail: false,
    current_version_id: 'v1',
    ...over,
  }
}

export interface RenderInViewerOptions {
  doc?: Partial<Document>
  /** What the type offers; derived from the document's type (as `DocumentViewer` does) when absent. */
  caps?: TypeCaps
  /** Laid over page 1 / preview / Overview / zoom 100 / panels open. */
  state?: Partial<Omit<ViewerState, 'set'>>
  /** The signed-in user's role; a member unless told otherwise. */
  role?: string
  wm?: Partial<WatermarkInfo>
  /** The copy shown; derived from `state.copy` and `wm` (the `resolveCopy` rule) when absent. */
  copy?: ViewerCopy | null
  presence?: Partial<ViewerPresenceInfo>
  workspaceName?: string
  /** Default 1440, the width `useElementWidth` falls back to. */
  rootWidth?: number
  /** Defaults to `rootWidth`: a wide viewer has a wide section. */
  sectionWidth?: number
  embedded?: { onClose(): void }
  dir?: 'ltr' | 'rtl'
}

function buildRouter() {
  const root = createRootRoute()
  const children = [
    createRoute({ getParentRoute: () => root, path: '/workspaces/$workspaceId' }),
    createRoute({
      getParentRoute: () => root,
      path: '/workspaces/$workspaceId/documents/$documentId',
      validateSearch: parseViewerSearch,
    }),
    // Anything else a part links to has somewhere to resolve.
    createRoute({ getParentRoute: () => root, path: '$' }),
  ]
  return createRouter({
    routeTree: root.addChildren(children),
    history: createMemoryHistory({ initialEntries: ['/workspaces/ws-1/documents/d1'] }),
  })
}

export function renderInViewer(
  ui: ReactNode,
  opts: RenderInViewerOptions = {},
): RenderResult & {
  set: Mock
  requestMode: Mock
  showTab: Mock
  attachInspector: Mock
  client: QueryClient
  router: ReturnType<typeof buildRouter>
} {
  // jsdom reports window.scrollTo as "not implemented". This router is a context only and does not
  // scroll today, but a part that navigates (a clicked Link) must not be the one to find out if that
  // changes, so it is stubbed for the length of this test.
  if (!vi.isMockFunction(window.scrollTo)) {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    onTestFinished(() => scrollTo.mockRestore())
  }
  const doc = makeDoc(opts.doc)
  const set = vi.fn()
  const requestMode = vi.fn()
  const showTab = vi.fn()
  const attachInspector = vi.fn()
  const state: ViewerState = {
    page: 1,
    mode: 'preview',
    copy: undefined,
    tab: 'overview',
    zoom: 100,
    thumbs: true,
    inspector: true,
    ...opts.state,
    set,
  }
  const wm: WatermarkInfo = { status: 'none', pageCount: 0, ...opts.wm }
  const rootWidth = opts.rootWidth ?? 1440
  // The same derivation as DocumentViewer (deriveViewerAccess: absent permissions mean allowed,
  // and the hold is isLegalHold, whichever wire shape the state arrives in).
  const value: ViewerContextValue = {
    doc,
    documentId: doc.id,
    workspaceId: doc.workspace_id,
    workspaceName: opts.workspaceName ?? 'Contracts',
    versionId: doc.current_version_id,
    caps: opts.caps ?? typeCapsOf(doc.mime_type, doc.doc_type, !!doc.current_version_id),
    state,
    requestMode,
    showTab,
    copy: opts.copy !== undefined ? opts.copy : resolveCopy(state.copy, wm),
    ...deriveViewerAccess(doc, opts.role),
    wm,
    presence: { status: null, peers: [], ...opts.presence },
    rootWidth,
    sectionWidth: opts.sectionWidth ?? rootWidth,
    embedded: opts.embedded,
    attachInspector,
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 }, mutations: { retry: false } },
  })
  const router = buildRouter()
  const dir = opts.dir ?? 'ltr'
  // A wrapper, so `rerender(ui)` keeps the providers.
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <DirectionProvider dir={dir}>
          <ViewerProvider value={value}>{dir === 'rtl' ? <div dir="rtl">{children}</div> : children}</ViewerProvider>
        </DirectionProvider>
      </RouterContextProvider>
    </QueryClientProvider>
  )
  return Object.assign(render(ui, { wrapper }), { set, requestMode, showTab, attachInspector, client, router })
}
