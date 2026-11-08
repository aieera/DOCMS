// The document viewer (spec §4, §5): the document route's whole page, and Quick look's body when
// `embedded`. It loads the document, shows the skeleton or the error page until it has one, then
// builds the context every part reads (the view state, what the type offers, the copy shown, what
// the user may do, presence) and lays out the header, the banners and the body.
//
// Import it by this path: the unmounted legacy `components/viewer/DocumentViewer.tsx` exports a
// component of the same name (PF-36).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'

import { getDocument } from '@/api/documents'
import { getWorkspace } from '@/api/workspaces'
import { useDocumentDetailGQL } from '@/hooks/useDocumentDetailGQL'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/store/authStore'

import { PdfSourceProvider } from './PdfSource'
import { useSignedUrl } from './pdfHooks'
import { RedactionBurnProvider } from './redactionBurn'
import { resolveMode, typeCapsOf } from './typeCaps'
import { usePresence } from './usePresence'
import { useRedactionDraft } from './useRedactionDraft'
import { useRedactionGuard } from './useRedactionGuard'
import { makeRequestMode, showTabPatch, useViewerState, type ViewerState } from './useViewerState'
import { resolveCopy, useWatermark } from './useWatermark'
import { ViewerBanners } from './ViewerBanners'
import { ViewerBody } from './ViewerBody'
import { deriveViewerAccess, ViewerProvider, type ViewerContextValue, type ViewerEmbedding } from './ViewerContext'
import { retryDocument, viewerErrorKind } from './viewerErrors'
import { ViewerHeader } from './ViewerHeader'
import { BP, useElementWidth } from './ViewerLayout'
import type { ViewerSearch, ViewerTab } from './viewerSearch'
import { ViewerError, ViewerSkeleton } from './ViewerStates'

export interface DocumentViewerProps {
  documentId: string
  workspaceId: string
  /** Quick look: a dialog over another page. No Back or theme, Close calls `onClose`, state in memory. */
  embedded?: ViewerEmbedding
}

/**
 * `showTab` for the context (C-I-1): the tab and the inspector, and, where the inspector is stacked
 * under the page, a scroll that brings it into view (at once when it is there, else as it mounts).
 * `attachInspector` is how the inspector hands its element over.
 */
function useShowTab(set: ViewerState['set'], narrow: boolean) {
  const inspector = useRef<{ element: HTMLElement | null; pending: boolean }>({ element: null, pending: false })
  const stacked = useRef(narrow)
  useLayoutEffect(() => {
    stacked.current = narrow
  })
  const reveal = (element: HTMLElement) => element.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  const attachInspector = useCallback((element: HTMLElement | null) => {
    inspector.current.element = element
    if (element && inspector.current.pending) {
      inspector.current.pending = false
      reveal(element)
    }
  }, [])
  const showTab = useCallback(
    (tab: ViewerTab) => {
      set(showTabPatch(tab))
      if (!stacked.current) return
      const { element } = inspector.current
      if (element) reveal(element)
      else inspector.current.pending = true
    },
    [set],
  )
  return { showTab, attachInspector }
}

/** The root's size class, from its own width (spec §4): the breakpoints hold in Quick look too. */
function sizeOf(width: number): 'xl' | 'lg' | 'md' | 'sm' | 'xs' {
  if (width <= BP.compact) return 'xs'
  if (width <= BP.stack) return 'sm'
  if (width <= BP.thumbs) return 'md'
  if (width <= BP.presence) return 'lg'
  return 'xl'
}

export function DocumentViewer({ documentId, workspaceId, embedded }: DocumentViewerProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const rootWidth = useElementWidth(rootRef)
  const sectionWidth = useElementWidth(sectionRef)
  const role = useAuthStore((s) => s.user?.role)

  // PF-15: the error page reports a 403 or a 404 itself (no toast over it), at once (no retries).
  const query = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => getDocument(documentId, { suppressErrorToast: true }),
    enabled: !!documentId,
    retry: retryDocument,
  })
  // The document's own workspace once it is known (C-M-13): a related document can belong to
  // another workspace than the one in the address bar, and Back, Close and the name follow it.
  const docWorkspaceId = query.data?.workspace_id || workspaceId
  // The workspace's name, for Back and the meta line; names change rarely.
  const workspace = useQuery({
    queryKey: ['workspace', docWorkspaceId],
    queryFn: () => getWorkspace(docWorkspaceId, { suppressErrorToast: true }),
    enabled: !!docWorkspaceId,
    staleTime: 5 * 60_000,
  })
  // ADR 0074: the one GraphQL aggregate per open (journey 55). It primes the deep panels; they keep
  // their REST queries, so a failure only says so in the console.
  const gql = useDocumentDetailGQL(documentId)
  useEffect(() => {
    if (!gql.isError) return
    const msg = gql.error instanceof Error ? gql.error.message : String(gql.error)
    console.warn(`[graphql-aggregate] ${documentId}: ${msg} — deep tabs falling back to REST`)
  }, [gql.isError, gql.error, documentId])

  const doc = query.data
  const versionId = doc?.current_version_id || undefined

  // A link's `doctype` (a brand-new note opens its editor before its first version exists, see
  // viewerSearch.ts) and whether it named a tab. A Quick look reads nothing from the address bar.
  // Each selects a primitive, so the viewer renders again only when that value changes.
  const linkDoctype = useSearch({
    strict: false,
    shouldThrow: false,
    select: (s) => (embedded ? undefined : s.doctype),
  }) as ViewerSearch['doctype']
  const linkNamesTab = useSearch({
    strict: false,
    shouldThrow: false,
    select: (s) => !embedded && s.tab !== undefined,
  }) === true

  const linkState = useViewerState(!!embedded)
  const caps = useMemo(
    () => typeCapsOf(doc?.mime_type, doc?.doc_type ?? linkDoctype, !!versionId),
    [doc?.mime_type, doc?.doc_type, linkDoctype, versionId],
  )
  const mode = resolveMode(linkState.mode, caps)
  // `?mode=redact` without a tab opens on Compliance, where the redaction queue is (PF-10): shown
  // at once, and written into the link (in place), so leaving the mode keeps the tab.
  const redactLink = mode === 'redact' && !embedded && !linkNamesTab
  const state = useMemo<ViewerState>(
    () => (redactLink ? { ...linkState, tab: 'compliance', inspector: true } : linkState),
    [redactLink, linkState],
  )
  const { set } = linkState
  useEffect(() => {
    if (redactLink) set(showTabPatch('compliance'))
  }, [redactLink, set])
  // A link that names a tab (SP3's "Ask about this file" is `?tab=analysis`) asks to see it: a
  // hidden inspector comes back, on arrival and on each document reached that way (C-I-1).
  useEffect(() => {
    if (linkNamesTab) set({ inspector: true })
  }, [linkNamesTab, documentId, set])

  const wm = useWatermark(documentId, versionId)
  const copy = resolveCopy(state.copy, wm)
  // PF-12: the viewer's one presence connection, read by both presence strips. It opens once the
  // document has loaded: a missing or forbidden document gets no socket.
  const presence = usePresence(doc ? documentId : '')
  // The redaction draft and the guard on leaving the mode live here, above the context, so the
  // context's `requestMode` is the guarded one (Task 13). Not keyed by document: a version (or
  // document) change empties the draft and says how many regions it dropped.
  const draft = useRedactionDraft(versionId)
  const base = useMemo(() => makeRequestMode(linkState.set), [linkState.set])
  const guard = useRedactionGuard(base, mode, draft, { embedded: !!embedded })
  // Quick look's ways out ask first too: its Close (the header's, through the context) and, through
  // the guard handed to the dialog, Escape and a click outside (C-I-2).
  const { confirmLeave } = guard
  const embedding = useMemo<ViewerEmbedding | undefined>(
    () => embedded && { ...embedded, onClose: () => confirmLeave(embedded.onClose) || embedded.onClose() },
    [embedded, confirmLeave],
  )
  const hasDoc = !!doc
  useLayoutEffect(() => {
    const hand = embedded?.setLeaveGuard
    if (!hand || !hasDoc) return
    hand(confirmLeave)
    return () => hand(null)
  }, [embedded, confirmLeave, hasDoc])

  const isPdf = caps.kind === 'pdf' && !!versionId
  const signed = useSignedUrl(documentId, isPdf ? versionId : undefined)

  const narrow = rootWidth <= BP.stack
  const { showTab, attachInspector } = useShowTab(set, narrow)

  const workspaceName = workspace.data?.name
  const value = useMemo<ViewerContextValue | null>(
    () =>
      doc
        ? {
            doc,
            documentId,
            workspaceId: docWorkspaceId,
            workspaceName,
            versionId,
            caps,
            state,
            requestMode: guard.requestMode,
            showTab,
            copy,
            ...deriveViewerAccess(doc, role),
            wm,
            presence,
            rootWidth,
            sectionWidth,
            embedded: embedding,
            attachInspector,
          }
        : null,
    [doc, documentId, docWorkspaceId, workspaceName, versionId, caps, state, guard.requestMode, showTab, copy, role, wm, presence, rootWidth, sectionWidth, embedding, attachInspector],
  )

  const loading = query.isPending && !!documentId

  let content
  if (loading) {
    content = <ViewerSkeleton embedded={embedded} />
  } else if (!value) {
    content = (
      <ViewerError
        kind={viewerErrorKind(query.error)}
        workspaceId={workspaceId}
        onRetry={() => void query.refetch()}
        embedded={embedded}
      />
    )
  } else {
    const viewer = (
      <ViewerProvider value={value}>
        <ViewerHeader />
        <ViewerBanners />
        <ViewerBody draft={draft} rootRef={rootRef} sectionRef={sectionRef} />
      </ViewerProvider>
    )
    content = (
      // Around every type, outermost: the Compliance tab and Redaction mode read the burn lock for
      // any document with a redaction queue, not only PDFs. It resets itself on another document.
      <RedactionBurnProvider documentId={documentId}>
        {isPdf && versionId ? (
          <PdfSourceProvider url={signed.data?.url ?? null} versionId={versionId}>
            {viewer}
          </PdfSourceProvider>
        ) : (
          viewer
        )}
        {/* Outside anything a mode change unmounts. */}
        {guard.dialog}
      </RedactionBurnProvider>
    )
  }

  return (
    <div
      ref={rootRef}
      data-testid="viewer-root"
      data-size={sizeOf(rootWidth)}
      aria-busy={loading || undefined}
      className={cn(
        'flex flex-col bg-background',
        // At 900px and below the canvas and the inspector stack and the page scrolls as one.
        narrow
          ? cn('h-auto overflow-visible', embedded ? 'min-h-full' : 'min-h-dvh')
          : cn('overflow-hidden', embedded ? 'h-full' : 'h-dvh min-h-[620px]'),
      )}
    >
      {content}
    </div>
  )
}
