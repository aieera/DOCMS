// The viewer's body (spec §4): the page thumbnails, the viewer section (toolbar, the find bar or the
// redaction band, the canvas) and the inspector, in that DOM order, start to end; stacked at 900px
// and below. It owns what lives between those parts: the page count and its clamp, find, the
// redaction tools, the keyboard, and focus going back to a toggle when its panel hides.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/cn'

import { FindBar, type FindResult } from './FindBar'
import { PageCanvas } from './PageCanvas'
import { useSignedUrl } from './pdfHooks'
import { RedactionBand } from './RedactionBand'
import { RedactionLayer } from './RedactionLayer'
import { TextModeView } from './TextModeView'
import { ThumbnailRail, type ThumbSource } from './ThumbnailRail'
import { TypeCanvas } from './TypeCanvas'
import { resolveMode } from './typeCaps'
import { useFindSource } from './useFindSource'
import type { RedactionDraft } from './useRedactionDraft'
import { useRedactionMode } from './useRedactionMode'
import { useViewerKeyboard } from './useViewerKeyboard'
import { useCurrentPdfMatch, useFocusReturn, usePageTextRenderer, useTurnScroll, useViewerPages } from './viewerBodyHooks'
import { useViewer } from './ViewerContext'
import { ViewerInspector } from './ViewerInspector'
import { BP } from './ViewerLayout'
import { clampPage, type ViewerCopy } from './viewerSearch'
import { ViewerToolbar } from './ViewerToolbar'

const REGION =
  'h-full min-h-0 w-full overflow-auto bg-canvas px-6 py-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

interface ViewerBodyProps {
  /** The regions drawn in Redaction mode and not applied yet (held by DocumentViewer, Task 13). */
  draft: RedactionDraft
  /** The viewer's root: the keyboard answers keys pressed inside it. */
  rootRef: RefObject<HTMLElement | null>
  /** The viewer section, which DocumentViewer measures for the toolbar (`sectionWidth`). */
  sectionRef: RefObject<HTMLElement>
}

export function ViewerBody({ draft, rootRef, sectionRef }: ViewerBodyProps) {
  const { t } = useTranslation('documents')
  const { caps, state, copy, wm, rootWidth, documentId, versionId } = useViewer()
  const mode = resolveMode(state.mode, caps)
  const stacked = rootWidth <= BP.stack

  // The page count, and the page inside it. A link past the end (or before the start) is put right
  // in place once the count is known (`set` writes with replace, so Back still leaves the viewer).
  const pages = useViewerPages()
  const pageCount = pages.known ? pages.count : 0
  const page = clampPage(state.page, pages.known ? pages.count : null)
  const { set } = state
  useEffect(() => {
    if (pages.known && state.page !== page) set({ page })
  }, [pages.known, state.page, page, set])

  // The scrolling region of whatever the canvas shows (a page, a picture, the text), for the keys.
  const canvasWrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return canvasWrapRef.current?.querySelector<HTMLElement>(':scope > [role="region"]') ?? null
      },
    }),
    [],
  )
  const thumbsRef = useRef<HTMLElement>(null)
  const findButtonRef = useRef<HTMLButtonElement>(null)
  const thumbsToggleRef = useRef<HTMLButtonElement>(null)
  const inspectorToggleRef = useRef<HTMLButtonElement>(null)

  // Find (spec 7.6). The plain bar and Find & redact's bar never open together: Redaction mode has
  // no plain Find, and a mode that has no find closes the bar.
  const findAvailable = mode !== 'redact' && (caps.find === 'pdf' || (caps.find === 'text-mode' && mode === 'text'))
  const [findOpen, setFindOpen] = useState(false)
  if (findOpen && !findAvailable) setFindOpen(false)
  const [find, setFind] = useState<FindResult | null>(null)
  const shownFind = findOpen ? find : null
  const findSource = useFindSource('find')
  // Called whatever the mode: a hook cannot be conditional (it fetches nothing outside redaction).
  const redactSource = useFindSource('redact')
  const closeFind = useCallback(() => {
    // Focus first, then the bar goes: it never drops to <body>.
    findButtonRef.current?.focus()
    setFindOpen(false)
  }, [])
  const goToMatch = useCallback(
    (m: { page: number }) => {
      if (m.page !== state.page) set({ page: m.page })
    },
    [state.page, set],
  )

  const redaction = useRedactionMode(draft)
  // Find & redact's bar gives focus back to its button when it closes, as the plain bar does to Find.
  const redactFindRef = useRef<HTMLButtonElement>(null)
  const closeRedactFind = () => {
    redactFindRef.current?.focus()
    redaction.closeFind()
  }

  // A page turn starts at the top of the new page (PageUp: at its end); the find bar's current
  // match on the PDF's text layer is marked and scrolled to.
  const turn = useTurnScroll(page, canvasRef)
  const pdfShown = caps.canvas === 'pdf' && mode !== 'text'
  useCurrentPdfMatch(canvasRef, pdfShown && shownFind?.current?.page === page ? shownFind.current : null)
  // Made for the page shown, in this render: the text layer is drawn once with its marks.
  const textRenderer = usePageTextRenderer(shownFind, page)

  useViewerKeyboard({
    rootRef,
    canvasRef,
    thumbsRef,
    pageCount,
    onTurn: turn.onTurn,
    // Escape closes the innermost thing the viewer has open (spec §12): a find bar, then the draw
    // tool. While one is open it hears Escape first, so Quick look stays open around it.
    layerOpen: findOpen || redaction.findOpen || redaction.band.drawing,
    onEscape: () => {
      if (findOpen) {
        closeFind()
        return true
      }
      if (redaction.findOpen) {
        closeRedactFind()
        return true
      }
      return redaction.stopDrawing()
    },
  })

  // The rail draws the copy the canvas shows: in Redaction mode the original (the boxes are drawn on
  // it), a watermarked copy only once its pages are ready, and nothing while the copy is undecided,
  // so the original never flashes before the watermarked pages.
  const shownCopy: ViewerCopy | null = mode === 'redact' && copy !== null ? 'original' : copy
  let thumbSource: ThumbSource | null = null
  if (shownCopy === 'original') thumbSource = { kind: 'original' }
  else if (shownCopy === 'watermarked' && wm.status === 'ready' && versionId) {
    thumbSource = { kind: 'watermarked', documentId, versionId }
  }
  const showThumbs = state.thumbs && caps.thumbs && pageCount > 1 && rootWidth > BP.thumbs && mode !== 'text' && thumbSource !== null
  const thumbsFocus = useFocusReturn(showThumbs, thumbsToggleRef)
  const inspectorFocus = useFocusReturn(state.inspector, inspectorToggleRef)

  const signed = useSignedUrl(documentId, caps.canvas === 'pdf' ? versionId : undefined)
  // While the count is not known, the canvas names the page asked for rather than "of 1".
  const labelCount = pages.known ? pages.count : Math.max(pages.count, page)

  let canvas
  if (mode === 'text') {
    canvas = (
      <div role="region" aria-label={t('viewer.canvas.region')} tabIndex={0} className={REGION}>
        <TextModeView pageCount={labelCount} findMatches={shownFind?.matches} findCurrent={shownFind?.current} />
      </div>
    )
  } else if (caps.canvas === 'pdf' && versionId) {
    canvas = (
      <PageCanvas
        documentId={documentId}
        versionId={versionId}
        page={page}
        pageCount={labelCount}
        zoom={state.zoom}
        copy={mode === 'redact' ? 'original' : copy}
        wm={wm}
        signedUrl={signed.data?.url ?? null}
        // A refetch that failed with an earlier URL in hand is not a failure.
        sourceFailed={signed.isError && !signed.data}
        onCopyChange={(next) => set({ copy: next })}
        overlay={redaction.layer && <RedactionLayer {...redaction.layer} />}
        textRenderer={textRenderer}
      />
    )
  } else {
    canvas = <TypeCanvas />
  }

  return (
    <div className={cn('flex min-h-0 flex-1', stacked && 'flex-col')}>
      {showThumbs && thumbSource && (
        <div className="contents" {...thumbsFocus}>
          <ThumbnailRail ref={thumbsRef} source={thumbSource} pageCount={pageCount} page={page} onPick={(n) => set({ page: n })} />
        </div>
      )}
      <section ref={sectionRef} aria-label={t('viewer.section')} className="flex min-w-0 flex-1 flex-col">
        <ViewerToolbar
          pageCount={pageCount}
          findOpen={findOpen}
          onToggleFind={() => (findOpen ? closeFind() : setFindOpen(true))}
          findButtonRef={findButtonRef}
          thumbsToggleRef={thumbsToggleRef}
          inspectorToggleRef={inspectorToggleRef}
        />
        {findOpen && (
          <FindBar source={findSource} flavour="find" page={page} onNavigate={goToMatch} onClose={closeFind} onResult={setFind} />
        )}
        {mode === 'redact' && <RedactionBand {...redaction.band} findButtonRef={redactFindRef} />}
        {redaction.findOpen && (
          <FindBar
            source={redactSource}
            flavour="redact"
            onMark={redaction.onMark}
            onNavigate={goToMatch}
            onClose={closeRedactFind}
          />
        )}
        <div ref={canvasWrapRef} className={cn('flex min-h-0 flex-1 flex-col', stacked && 'min-h-[560px]')}>
          {canvas}
        </div>
      </section>
      {state.inspector && (
        <div className="contents" {...inspectorFocus}>
          <ViewerInspector />
        </div>
      )}
      {/* The Apply dialog, outside anything an Apply or a mode change unmounts. */}
      {redaction.dialogs}
    </div>
  )
}
