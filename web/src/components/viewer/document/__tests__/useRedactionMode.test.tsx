// Fix round 1 of Task 13, at the hook level: what the Apply dialog confirmed is what is sent (M1),
// a version change closes it and says how many pending regions it dropped (I1), Mark says why it
// marked nothing (M8), and the two dialogs pass axe in light, dark and RTL (M6).
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { http, HttpResponse } from 'msw'
import { useEffect, type ReactNode } from 'react'
import { skipToken, useQuery } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ drawn: true }))
// Drawn redaction (BB-410, DEF-14) is off in the catalogue; this file tests it on unless
// `flags.drawn` says otherwise. `can` and `Capable` are replaced together (PF-32).
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'viewer.drawnRedaction' ? flags.drawn : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
vi.mock('@/lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
// What stops a burn (B-I1): no record, no WORM lock, no compliance hold unless a test says so.
vi.mock('@/api/records', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/records')>()),
  getRecordForDocument: vi.fn(),
}))
vi.mock('@/api/integrity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/integrity')>()),
  getWormStatus: vi.fn(),
}))
vi.mock('@/api/holds', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/holds')>()),
  listActiveHolds: vi.fn(),
}))
vi.mock('@/api/ocr', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/ocr')>()), getOCR: vi.fn() }))
vi.mock('@/api/redaction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/redaction')>()),
  listRedactionCandidates: vi.fn(async () => ({ candidates: [], total: 0, limit: 500, offset: 0 })),
}))

import { listActiveHolds } from '@/api/holds'
import { getWormStatus } from '@/api/integrity'
import { getOCR } from '@/api/ocr'
import { listRedactionCandidates } from '@/api/redaction'
import { getRecordForDocument, type RecordRow } from '@/api/records'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { server } from '@/test/mocks/server'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { ApplyRedactionsDialog } from '../ApplyRedactionsDialog'
import { IDLE_PDF, PdfContext, type PdfState } from '../pdfHooks'
import { RedactionBurnProvider } from '../redactionBurn'
import { useRedactionDraft, type RedactionDraft } from '../useRedactionDraft'
import { useRedactionGuard } from '../useRedactionGuard'
import { useRedactionMode, type RedactionMode } from '../useRedactionMode'
import { ViewerProvider, useViewer } from '../ViewerContext'
import { deferred, fakePage, pagedPdf, pdfState, type FakePage } from './pdfFakes'
import { renderInViewer } from './viewerTestUtils'

type Api = { mode: RedactionMode; draft: RedactionDraft }

function Inner({ onRender }: { onRender(api: Api): void }) {
  const { versionId } = useViewer()
  const draft = useRedactionDraft(versionId)
  const mode = useRedactionMode(draft)
  // Watches the OCR cache entry the mode reads (no fetch of its own), so a test can wait for the
  // pages to be in before it marks: Mark says "not ready" until they are.
  const ocr = useQuery({ queryKey: ['ocr', 'd1', versionId], queryFn: skipToken })
  useEffect(() => onRender({ mode, draft }))
  return (
    <>
      <output data-testid="draft">{draft.regions.length}</output>
      <output data-testid="ocr">{ocr.data ? 'ready' : 'loading'}</output>
      {mode.dialogs}
    </>
  )
}

// The viewer as Task 14 will hold it, with the version and the loaded PDF under the test's control.
function Probe({ versionId, pdf, onRender }: { versionId: string; pdf: PdfState; onRender(api: Api): void }) {
  const outer = useViewer()
  return (
    <PdfContext.Provider value={pdf}>
      <RedactionBurnProvider documentId="d1">
        <ViewerProvider value={{ ...outer, versionId }}>
          <Inner onRender={onRender} />
        </ViewerProvider>
      </RedactionBurnProvider>
    </PdfContext.Provider>
  )
}

let api!: Api
const onRender = (a: Api) => {
  api = a
}
const box = (x: number) => ({ x, y: 0.1, w: 0.2, h: 0.05 })
let posted: { regions: unknown[] }[] = []

function renderProbe(pdf: PdfState = pdfState(pagedPdf([fakePage()]))) {
  return renderInViewer(<Probe versionId="v1" pdf={pdf} onRender={onRender} />, { role: 'admin', state: { mode: 'redact' } })
}

beforeEach(() => {
  posted = []
  flags.drawn = true
  vi.mocked(getRecordForDocument).mockReset().mockResolvedValue(null)
  vi.mocked(getWormStatus).mockReset().mockResolvedValue({ locked: false, worm_retain_until: null })
  vi.mocked(listActiveHolds).mockReset().mockResolvedValue([])
  vi.mocked(listRedactionCandidates).mockResolvedValue({ candidates: [], total: 0, limit: 500, offset: 0 })
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
  vi.mocked(getOCR).mockResolvedValue({
    status: 'completed',
    total_pages: 1,
    avg_confidence: 1,
    pages: [
      {
        id: 'o1', version_id: 'v1', page_number: 1, text_content: 'SSN 1', confidence: 1, bounding_boxes: [], created_at: '',
        word_boxes: { page_width: 612, page_height: 792, words: [{ start: 0, end: 3, x0: 72, y0: 90, x1: 100, y1: 102 }] },
      },
    ],
  })
  server.use(
    http.post('*/api/v1/documents/d1/redact', async ({ request }) => {
      posted.push((await request.json()) as { regions: unknown[] })
      return HttpResponse.json({ redaction_id: 'r', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 })
    }),
    http.get('*/api/v1/documents/d1', () => HttpResponse.json({ id: 'd1', current_version_id: 'v1' })),
  )
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('Apply sends what the dialog confirmed (M1)', () => {
  it('a region marked after the dialog opened is not sent, and stays in the draft', async () => {
    const user = userEvent.setup()
    renderProbe()
    act(() => api.draft.addMany([{ page: 1, box: box(0.1), source: 'draw' }, { page: 1, box: box(0.4), source: 'draw' }]))
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog', { name: 'Apply 2 redactions' })
    // An async Mark landing while the dialog is open.
    act(() => api.draft.add({ page: 1, box: box(0.7), source: 'find' }))
    expect(within(dialog).getByRole('heading', { name: 'Apply 2 redactions' })).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].regions).toHaveLength(2)
    await waitFor(() => expect(screen.getByTestId('draft')).toHaveTextContent('1'))
  })

  it('a version change closes the dialog, sends nothing, and says how many regions it dropped (I1)', async () => {
    const { rerender } = renderProbe()
    act(() => api.draft.addMany([{ page: 1, box: box(0.1), source: 'draw' }, { page: 1, box: box(0.4), source: 'draw' }]))
    act(() => api.mode.band.onApply())
    await screen.findByRole('dialog')
    rerender(<Probe versionId="v2" pdf={pdfState(pagedPdf([fakePage()]), 'v2')} onRender={onRender} />)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('draft')).toHaveTextContent('0')
    expect(notify.warning).toHaveBeenCalledWith(
      'The document moved to a new version, so 2 pending redactions were discarded. Mark them again on this version.',
    )
    expect(posted).toHaveLength(0)
  })
})

describe('a version that moves while the request is out (N4, N3)', () => {
  it('the burn keeps the version it sent from; the other version locks it; unlocking drops its regions, said with the count', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let answer!: (r: Response) => void
    let current = 'v1'
    server.use(
      http.post('*/api/v1/documents/d1/redact', async ({ request }) => {
        posted.push((await request.json()) as { regions: unknown[] })
        return new Promise<Response>((resolve) => {
          answer = resolve
        })
      }),
      http.get('*/api/v1/documents/d1', () => HttpResponse.json({ id: 'd1', current_version_id: current })),
      // Someone else's upload, not a redacted copy.
      http.get('*/api/v1/documents/d1/versions', () =>
        HttpResponse.json({ versions: [{ id: 'v2', document_id: 'd1', version_number: 2, change_summary: 'Uploaded', created_by: 'x', created_by_name: 'X', size_bytes: 1, created_at: '' }] }),
      ),
    )
    const { rerender } = renderProbe()
    act(() => api.draft.addMany([{ page: 1, box: box(0.1), source: 'draw' }, { page: 1, box: box(0.4), source: 'draw' }]))
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(posted).toHaveLength(1))
    // The sent regions left the draft with the request: the version change below drops nothing.
    expect(screen.getByTestId('draft')).toHaveTextContent('0')

    current = 'v2'
    rerender(<Probe versionId="v2" pdf={pdfState(pagedPdf([fakePage()]), 'v2')} onRender={onRender} />)
    await act(async () => answer(HttpResponse.json({ redaction_id: 'r', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 })))
    await waitFor(() => expect(notify.success).toHaveBeenCalledWith('Redaction queued. The redacted copy becomes a new version.'))
    expect(notify.warning).not.toHaveBeenCalledWith(expect.stringContaining('discarded'))

    // v2 is not this burn's copy: the lock stays, as stalled.
    await act(() => vi.advanceTimersByTimeAsync(5000))
    await waitFor(() =>
      expect(notify.warning).toHaveBeenCalledWith(
        "A new version became current, but it isn't the redacted copy. Check the document's activity before applying again.",
      ),
    )
    expect(api.mode.band.draftCount).toBe(0)

    // Unlocking on v2: the regions were drawn on v1's pages, so they are not put back, and that is said.
    act(() => api.mode.band.onUnlock())
    expect(notify.warning).toHaveBeenCalledWith(
      'The document moved to a new version, so 2 pending redactions were discarded. Mark them again on this version.',
    )
    expect(screen.getByTestId('draft')).toHaveTextContent('0')
    vi.useRealTimers()
  })
})

describe('the version is checked again just before the request goes out', () => {
  it('a version change while the pages are measured sends nothing from the old version', async () => {
    const user = userEvent.setup()
    const page = deferred<FakePage>()
    let holding = false
    const pdf = {
      numPages: 1,
      getPage: vi.fn((): Promise<FakePage> => (holding ? page.promise : Promise.resolve(fakePage()))),
    }
    const state = pdfState(pdf as unknown as ReturnType<typeof pagedPdf>)
    const { rerender } = renderProbe(state)
    act(() => api.draft.addMany([{ page: 1, box: box(0.1), source: 'draw' }, { page: 1, box: box(0.4), source: 'draw' }]))
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    holding = true
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    // The measurement is out; the document moves to v2 meanwhile (same loaded file, for the test).
    rerender(<Probe versionId="v2" pdf={{ ...state, versionId: 'v2' }} onRender={onRender} />)
    await act(async () => page.resolve(fakePage()))
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('The document moved to a new version, so nothing was sent.'))
    expect(posted).toHaveLength(0)
  })
})

describe('Mark says why it marked nothing (M8)', () => {
  it('while the pages are still loading', async () => {
    renderProbe(IDLE_PDF)
    act(() => api.mode.onMark([{ page: 1, start: 0, end: 3 }]))
    expect(notify.info).toHaveBeenCalledWith('The pages are still loading, so nothing was marked. Try again in a moment.')
    expect(screen.getByTestId('draft')).toHaveTextContent('0')
  })

  it('when the version changed while it was marking', async () => {
    const page = deferred<FakePage>()
    const pdf = { numPages: 1, getPage: vi.fn(() => page.promise) }
    const { rerender } = renderProbe(pdfState(pdf as unknown as ReturnType<typeof pagedPdf>))
    // The OCR pages must be in before Mark, or it says "not ready" instead (a race under load).
    await waitFor(() => expect(screen.getByTestId('ocr')).toHaveTextContent('ready'))
    act(() => api.mode.onMark([{ page: 1, start: 0, end: 3 }]))
    rerender(<Probe versionId="v2" pdf={IDLE_PDF} onRender={onRender} />)
    await act(async () => page.resolve(fakePage()))
    // A generous wait: the warning lands after the page read settles, which a loaded full run delays.
    await waitFor(
      () =>
        expect(notify.warning).toHaveBeenCalledWith('The document moved to a new version while marking, so nothing was marked. Search again.'),
      { timeout: 5000 },
    )
    expect(screen.getByTestId('draft')).toHaveTextContent('0')
  })
})

describe('the draft says what a version change dropped (I1)', () => {
  it('only when it held regions, with the count', async () => {
    function Draft({ v }: { v: string }) {
      const draft = useRedactionDraft(v)
      return (
        <>
          <button type="button" onClick={() => draft.add({ page: 1, box: box(0.1), source: 'draw' })}>
            Add
          </button>
          <output>{draft.regions.length}</output>
        </>
      )
    }
    const user = userEvent.setup()
    const { rerender } = render(<Draft v="v1" />)
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('status')).toHaveTextContent('1')
    rerender(<Draft v="v2" />)
    await waitFor(() =>
      expect(notify.warning).toHaveBeenCalledWith(
        'The document moved to a new version, so 1 pending redaction was discarded. Mark it again on this version.',
      ),
    )
    rerender(<Draft v="v3" />)
    expect(notify.warning).toHaveBeenCalledTimes(1)
  })
})

// B-C1: drawn redaction is off until DEF-14. With it off the hook offers no tool: nothing can be
// drawn or found, and no dialog opens, so nothing is ever sent to `POST /redact`.
describe('with drawn redaction off (B-C1)', () => {
  it('turns no tool on and opens no Apply dialog', async () => {
    flags.drawn = false
    renderProbe()
    act(() => api.mode.band.onToggleDraw())
    act(() => api.mode.band.onToggleFind())
    expect(api.mode.band.drawing).toBe(false)
    expect(api.mode.findOpen).toBe(false)
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    act(() => api.mode.band.onApply())
    await act(async () => {})
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(getRecordForDocument).not.toHaveBeenCalled()
    expect(posted).toHaveLength(0)
  })
})

// B-I1: a document that may not change is checked when Apply is pressed, and again as the request
// goes out, so a dialog opened before the record, the WORM status or the holds were read cannot send.
describe('a document that may not change (B-I1)', () => {
  it('Apply does not open the dialog once the record is known to be declared', async () => {
    vi.mocked(getRecordForDocument).mockResolvedValue({ id: 'r1', disposition_state: 'declared' } as RecordRow)
    renderProbe()
    await waitFor(() => expect(getRecordForDocument).toHaveBeenCalled())
    await act(async () => {})
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    act(() => api.mode.band.onApply())
    await act(async () => {})
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a dialog opened while that was read says why and sends nothing once it is known', async () => {
    const user = userEvent.setup()
    const record = deferred<RecordRow | null>()
    vi.mocked(getRecordForDocument).mockReturnValue(record.promise)
    renderProbe()
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog', { name: 'Apply 1 redaction' })
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await act(async () => record.resolve({ id: 'r1', disposition_state: 'cutoff_pending' } as RecordRow))
    const reason = "This document is a declared record, so it can't be redacted until its disposition."
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Apply' })).toHaveAccessibleDescription(reason))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await act(async () => {})
    expect(posted).toHaveLength(0)
    expect(screen.getByTestId('draft')).toHaveTextContent('1')
  })

  it('a dialog whose Apply is pressed before the reads return sends nothing, and says it could not check', async () => {
    const user = userEvent.setup()
    vi.mocked(getWormStatus).mockReturnValue(new Promise(() => {}))
    renderProbe()
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog', { name: 'Apply 1 redaction' })
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith(
        "Couldn't check whether this document is held, a declared record or WORM-locked, so redaction is unavailable. Reload to try again.",
      ),
    )
    expect(posted).toHaveLength(0)
    expect(screen.getByTestId('draft')).toHaveTextContent('1')
  })
})

// B-M9: a page whose recognised text was measured on a page of another size is refused, named.
describe('a page whose OCR size is not the page’s (B-M9)', () => {
  it('sends nothing and names the page', async () => {
    const user = userEvent.setup()
    renderProbe(pdfState(pagedPdf([fakePage(595.28, 841.89)])))
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    await waitFor(() => expect(getRecordForDocument).toHaveBeenCalled())
    await act(async () => {})
    act(() => api.mode.band.onApply())
    const dialog = await screen.findByRole('dialog', { name: 'Apply 1 redaction' })
    await user.type(within(dialog).getByLabelText('Reason'), 'PII')
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith("The text positions found on page 1 don't match the page itself, so nothing was sent."),
    )
    expect(posted).toHaveLength(0)
  })
})

// B-I2: the band's burn leaves the queue's approved candidates on the old version, so it waits for
// them to be applied or rejected.
describe('approved candidates waiting in the queue (B-I2)', () => {
  it('tell the band, and Apply opens no dialog', async () => {
    vi.mocked(listRedactionCandidates).mockResolvedValue({
      candidates: [{ id: 'c1', document_id: 'd1', version_id: 'v1', source: 'ner', entity_type: 'email', entity_value: 'a@b.c', rectangles: [], status: 'approved', created_at: '' }],
      total: 1,
      limit: 500,
      offset: 0,
    })
    renderProbe()
    await waitFor(() => expect(api.mode.band.approvedWaiting).toBe(true))
    act(() => api.draft.add({ page: 1, box: box(0.1), source: 'draw' }))
    act(() => api.mode.band.onApply())
    await act(async () => {})
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('the dialogs (M6)', () => {
  it('Apply says what it is waiting for until a reason is typed', async () => {
    const user = userEvent.setup()
    render(<ApplyRedactionsDialog open onOpenChange={vi.fn()} count={2} onConfirm={vi.fn(async () => {})} />)
    const apply = within(screen.getByRole('dialog')).getByRole('button', { name: 'Apply' })
    const hint = 'A reason is required. It is kept with the redaction in the audit trail.'
    expect(apply).toHaveAccessibleDescription(hint)
    expect(screen.getByLabelText('Reason')).toHaveAccessibleDescription(hint)
    await user.type(screen.getByLabelText('Reason'), 'PII')
    expect(apply).not.toHaveAccessibleDescription(hint)
  })

  it('Apply and the discard confirm have no axe violations in light, dark and RTL', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    function Leave() {
      const draft = useRedactionDraft('v1')
      const guard = useRedactionGuard(vi.fn(), 'redact', draft)
      return (
        <>
          <button type="button" onClick={() => draft.add({ page: 1, box: box(0.1), source: 'draw' })}>
            Add
          </button>
          <button type="button" onClick={() => guard.requestMode('preview')}>
            Leave
          </button>
          {guard.dialog}
        </>
      )
    }
    const user = userEvent.setup()
    for (const mode of AXE_MODES) {
      if (mode === 'rtl') await i18n.changeLanguage('ar')
      const a = render(inMode(<ApplyRedactionsDialog open onOpenChange={vi.fn()} count={2} onConfirm={vi.fn(async () => {})} />, mode))
      await expectNoAxeViolations(screen.getByRole('dialog'))
      a.unmount()

      // Inside a router: the guard also blocks a route change away from pending regions.
      const d = renderInViewer(inMode(<Leave />, mode))
      await user.click(screen.getByRole('button', { name: 'Add' }))
      await user.click(screen.getByRole('button', { name: 'Leave' }))
      await expectNoAxeViolations(await screen.findByRole('alertdialog'))
      d.unmount()
      await i18n.changeLanguage('en')
    }
  })
})
