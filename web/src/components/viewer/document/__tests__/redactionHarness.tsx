// A stand-in for Task 14's ViewerBody, for the redaction tests (PF-39): it owns the draft and the
// mode guard the way DocumentViewer will, nests a ViewerProvider whose `requestMode` is the guarded
// one and whose page and mode follow `set`, and renders the band, the redact find bar, the overlay
// and the Compliance tab (whose heavy parts each test file stubs). Render it with `renderInViewer`.
import { useCallback, useMemo, useState, type ReactNode } from 'react'

import { FindBar } from '../FindBar'
import { RedactionBand } from '../RedactionBand'
import { RedactionLayer } from '../RedactionLayer'
import { RedactionBurnProvider } from '../redactionBurn'
import { PdfContext, type PdfState } from '../pdfHooks'
import { ComplianceTab } from '../tabs/ComplianceTab'
import { useFindSource } from '../useFindSource'
import { useRedactionDraft, type RedactionDraft } from '../useRedactionDraft'
import { useRedactionGuard } from '../useRedactionGuard'
import { useRedactionMode } from '../useRedactionMode'
import { makeRequestMode, type ViewerState } from '../useViewerState'
import { ViewerProvider, useViewer } from '../ViewerContext'

type Patch = Parameters<ViewerState['set']>[0]

export function RedactionHarness({ pdf, children }: { pdf: PdfState; children?: ReactNode }) {
  const outer = useViewer()
  const outerSet = outer.state.set
  const [link, setLink] = useState({ page: outer.state.page, mode: outer.state.mode, tab: outer.state.tab })
  // Every patch reaches the test's mock, and the page, mode and tab follow it, as the URL would.
  const set = useCallback(
    (patch: Patch) => {
      outerSet(patch)
      setLink((l) => ({
        page: patch.page ?? l.page,
        mode: patch.mode ?? l.mode,
        tab: patch.tab ?? l.tab,
      }))
    },
    [outerSet],
  )
  const state = useMemo<ViewerState>(() => ({ ...outer.state, ...link, set }), [outer.state, link, set])
  const draft = useRedactionDraft(outer.versionId)
  const base = useMemo(() => makeRequestMode(set), [set])
  const guard = useRedactionGuard(base, state.mode, draft)
  const value = { ...outer, state, requestMode: guard.requestMode }

  return (
    <PdfContext.Provider value={pdf}>
      <RedactionBurnProvider documentId={outer.documentId}>
        <ViewerProvider value={value}>
          <Body draft={draft} />
          {children}
        </ViewerProvider>
        {guard.dialog}
      </RedactionBurnProvider>
    </PdfContext.Provider>
  )
}

function Body({ draft }: { draft: RedactionDraft }) {
  const { state, requestMode } = useViewer()
  const redaction = useRedactionMode(draft)
  const source = useFindSource('redact')
  return (
    <>
      <button type="button" onClick={() => requestMode('preview')}>
        Leave redaction
      </button>
      <button type="button" onClick={() => state.set({ page: state.page + 1 })}>
        Next page
      </button>
      <button type="button" onClick={() => redaction.stopDrawing()}>
        Escape
      </button>
      <output data-testid="harness-mode">{state.mode}</output>
      <output data-testid="harness-draft">{JSON.stringify(draft.regions.map((r) => ({ page: r.page, source: r.source })))}</output>
      {state.mode === 'redact' && <RedactionBand {...redaction.band} />}
      {redaction.findOpen && (
        <FindBar source={source} flavour="redact" onNavigate={() => {}} onClose={redaction.closeFind} onMark={redaction.onMark} />
      )}
      <div data-testid="harness-page" style={{ position: 'relative' }}>
        {redaction.layer && <RedactionLayer {...redaction.layer} />}
      </div>
      <ComplianceTab />
      {redaction.dialogs}
    </>
  )
}
