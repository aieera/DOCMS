// The band under the toolbar in Redaction mode (Task 13): what it offers to whom, the guard on
// rotated or cropped pages (BB-403), the Apply lock, and Find & redact skipping rotated pages.
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ rotated: false, drawn: true }))
// BB-403 is off in the catalogue; `flags.rotated` turns it on. Drawn redaction (BB-410, DEF-14) is
// off in the catalogue too; this file tests the band with it on unless `flags.drawn` says otherwise.
// `can` and `Capable` are replaced together (PF-32).
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) =>
    cap === 'viewer.redactRotatedPages' ? flags.rotated : cap === 'viewer.drawnRedaction' ? flags.drawn : actual.can(cap)
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})
vi.mock('@/api/ocr', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/ocr')>()), getOCR: vi.fn() }))
vi.mock('@/api/redaction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/redaction')>()),
  listRedactionCandidates: vi.fn(),
}))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: vi.fn(),
  // The burn polls the document; here it never moves on.
  getDocument: vi.fn(async () => ({ id: 'd1', current_version_id: 'v1' })),
}))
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
// The Compliance tab's own parts (the harness renders the tab).
vi.mock('@/components/documents/RetentionExemptToggle', () => ({ RetentionExemptToggle: () => null }))
vi.mock('@/components/records/RecordStatus', () => ({ RecordStatus: () => null }))
vi.mock('@/components/records/IntegrityStatus', () => ({ IntegrityStatus: () => null }))
vi.mock('@/components/intelligence/CompliancePanel', () => ({ CompliancePanel: () => null }))
vi.mock('@/components/intelligence/RedactionReviewPanel', () => ({ RedactionReviewPanel: () => null }))

import { getVersions } from '@/api/documents'
import { listActiveHolds, type LegalHold } from '@/api/holds'
import { getWormStatus } from '@/api/integrity'
import { getRecordForDocument, type RecordRow } from '@/api/records'
import { getOCR, type OCRPage } from '@/api/ocr'
import { listRedactionCandidates } from '@/api/redaction'
import { notify } from '@/lib/notify'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { RedactionBand, type RedactionBandProps } from '../RedactionBand'
import { RedactionBurnProvider, useRedactionBurn } from '../redactionBurn'
import { PdfContext } from '../pdfHooks'
import { fakePage, pagedPdf, pdfState, type FakePage } from './pdfFakes'
import { RedactionHarness } from './redactionHarness'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const ROTATED = "Redaction isn't available on rotated or cropped pages"

function ocrPage(n: number, text: string, words: Array<[number, number, number]> = []): OCRPage {
  return {
    id: `o${n}`,
    version_id: 'v1',
    page_number: n,
    text_content: text,
    confidence: 1,
    bounding_boxes: [],
    word_boxes: words.length
      ? { page_width: 612, page_height: 792, words: words.map(([start, end, x0]) => ({ start, end, x0, y0: 90, x1: x0 + 40, y1: 102 })) }
      : [],
    created_at: '2026-01-05T09:00:00Z',
  }
}

function serveOcr(pages: OCRPage[]) {
  vi.mocked(getOCR).mockResolvedValue({ pages, status: 'completed', total_pages: pages.length, avg_confidence: 1 })
}

function StartBurn() {
  const burn = useRedactionBurn()
  return (
    <button
      type="button"
      onClick={() => {
        const id = burn.reserve('regions', undefined, 'v1')
        if (id !== null) burn.confirm(id)
      }}
    >
      Start burn
    </button>
  )
}

function renderBand(
  props: Partial<RedactionBandProps> = {},
  opts: RenderInViewerOptions & { pages?: FakePage[] } = {},
) {
  const all: RedactionBandProps = {
    drawing: false,
    onToggleDraw: vi.fn(),
    findOpen: false,
    onToggleFind: vi.fn(),
    draftCount: 0,
    onApply: vi.fn(),
    onUnlock: vi.fn(),
    ...props,
  }
  const pdf = pdfState(pagedPdf(opts.pages ?? [fakePage()]))
  const r = renderInViewer(
    <PdfContext.Provider value={pdf}>
      <RedactionBurnProvider documentId="d1">
        <RedactionBand {...all} />
        <StartBurn />
      </RedactionBurnProvider>
    </PdfContext.Provider>,
    { role: 'admin', ...opts, state: { mode: 'redact', tab: 'compliance', ...opts.state } },
  )
  return { ...r, props: all }
}

beforeEach(() => {
  flags.rotated = false
  flags.drawn = true
  vi.mocked(getRecordForDocument).mockReset().mockResolvedValue(null)
  vi.mocked(getWormStatus).mockReset().mockResolvedValue({ locked: false, worm_retain_until: null })
  vi.mocked(listActiveHolds).mockReset().mockResolvedValue([])
  serveOcr([ocrPage(1, 'SSN 1', [[0, 3, 72]])])
  vi.mocked(listRedactionCandidates).mockResolvedValue({ candidates: [], total: 0, limit: 500, offset: 0 })
  vi.mocked(getVersions).mockResolvedValue([])
  for (const fn of Object.values(notify)) vi.mocked(fn).mockClear()
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<RedactionBand> for everyone', () => {
  it('says what the mode is', () => {
    renderBand({}, { role: 'member' })
    expect(screen.getByText('Redaction mode.')).toBeInTheDocument()
    expect(screen.getByText('Draw a box over text or images to hide them, then review and apply.')).toBeInTheDocument()
  })

  it('gives a member no tools', async () => {
    renderBand({}, { role: 'member' })
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Draw area' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find & redact' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Apply 0 redactions' })).not.toBeInTheDocument()
  })

  it('gives a manager no tools on a type that only has the queue (an image)', async () => {
    renderBand({}, { doc: { mime_type: 'image/png' } })
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Draw area' })).not.toBeInTheDocument()
  })
})

describe('<RedactionBand> tools for managers on a PDF', () => {
  it('offers Draw area as a pressed toggle on a plain page', async () => {
    const user = userEvent.setup()
    const { props, rerender } = renderBand()
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(draw).not.toHaveAttribute('aria-disabled'))
    expect(draw).toHaveAttribute('aria-pressed', 'false')
    await user.click(draw)
    expect(props.onToggleDraw).toHaveBeenCalledTimes(1)
    rerender(
      <PdfContext.Provider value={pdfState(pagedPdf([fakePage()]))}>
        <RedactionBurnProvider documentId="d1">
          <RedactionBand {...props} drawing />
        </RedactionBurnProvider>
      </PdfContext.Provider>,
    )
    expect(screen.getByRole('button', { name: 'Draw area' })).toHaveAttribute('aria-pressed', 'true')
  })

  it.each([
    ['rotated 90', fakePage(612, 792, 90)],
    ['cropped from (18, 18)', { ...fakePage(), view: [18, 18, 594, 774] }],
  ])('on a page %s, keeps Draw area and Find & redact focusable but unavailable, and says why', async (_name, page) => {
    const user = userEvent.setup()
    const { props } = renderBand({}, { pages: [page] })
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(draw).toHaveAccessibleDescription(ROTATED))
    expect(draw).toHaveAttribute('aria-disabled', 'true')
    const find = await screen.findByRole('button', { name: 'Find & redact' })
    expect(find).toHaveAttribute('aria-disabled', 'true')
    expect(find).toHaveAccessibleDescription(ROTATED)
    await user.click(draw)
    await user.click(find)
    expect(props.onToggleDraw).not.toHaveBeenCalled()
    expect(props.onToggleFind).not.toHaveBeenCalled()
  })

  it('refuses a scaled page (/UserUnit 2), saying why, even with viewer.redactRotatedPages on', async () => {
    flags.rotated = true
    renderBand({}, { pages: [{ ...fakePage(), userUnit: 2 }] })
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(draw).toHaveAccessibleDescription("Redaction isn't available on scaled pages"))
    expect(draw).toHaveAttribute('aria-disabled', 'true')
    expect(await screen.findByRole('button', { name: 'Find & redact' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('locks Draw area and Find & redact while a burn runs (the new version would empty the draft)', async () => {
    const user = userEvent.setup()
    const { props } = renderBand()
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(draw).not.toHaveAttribute('aria-disabled'))
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    const find = screen.getByRole('button', { name: 'Find & redact' })
    for (const tool of [draw, find]) {
      expect(tool).toHaveAttribute('aria-disabled', 'true')
      expect(tool).toHaveAccessibleDescription('Another redaction is being applied')
    }
    await user.click(draw)
    await user.click(find)
    expect(props.onToggleDraw).not.toHaveBeenCalled()
    expect(props.onToggleFind).not.toHaveBeenCalled()
  })

  it('lifts the guard on a rotated page when viewer.redactRotatedPages is on (BB-403)', async () => {
    flags.rotated = true
    renderBand({}, { pages: [fakePage(612, 792, 90)] })
    const draw = await screen.findByRole('button', { name: 'Draw area' })
    await act(async () => {})
    expect(draw).not.toHaveAttribute('aria-disabled')
    expect(draw).not.toHaveAccessibleDescription(ROTATED)
    expect(await screen.findByRole('button', { name: 'Find & redact' })).not.toHaveAttribute('aria-disabled')
  })

  it('offers Find & redact only when some OCR page of the version has word boxes', async () => {
    serveOcr([ocrPage(1, 'SSN 1'), ocrPage(2, 'SSN 2')])
    renderBand()
    await screen.findByRole('button', { name: 'Draw area' })
    await waitFor(() => expect(getOCR).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Find & redact' })).not.toBeInTheDocument()
  })

  it('opens and closes Find & redact as a pressed toggle', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ findOpen: true })
    const find = await screen.findByRole('button', { name: 'Find & redact' })
    expect(find).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(find).not.toHaveAttribute('aria-disabled'))
    await user.click(find)
    expect(props.onToggleFind).toHaveBeenCalledTimes(1)
  })
})

describe('<RedactionBand> Apply', () => {
  it('is unavailable with nothing drawn, and keeps focus (aria-disabled, PF-13)', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ draftCount: 0 })
    const apply = screen.getByRole('button', { name: 'Apply 0 redactions' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).not.toBeDisabled()
    await user.click(apply)
    expect(props.onApply).not.toHaveBeenCalled()
  })

  it('applies the drawn regions, counting them', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ draftCount: 2 })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Apply 2 redactions' })).not.toHaveAttribute('aria-disabled'))
    await user.click(screen.getByRole('button', { name: 'Apply 2 redactions' }))
    expect(props.onApply).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Apply 2 redactions' })).not.toHaveAttribute('aria-disabled')
  })

  it('locks while a burn is queued (BB-405), saying why', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ draftCount: 2 })
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    const apply = screen.getByRole('button', { name: 'Apply 2 redactions' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).toHaveAccessibleDescription('Another redaction is being applied')
    await user.click(apply)
    expect(props.onApply).not.toHaveBeenCalled()
  })

  it('locks under legal hold, saying why (the server would refuse)', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ draftCount: 1 }, { doc: { lifecycle_state: 'legal_hold' } })
    const apply = screen.getByRole('button', { name: 'Apply 1 redaction' })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).toHaveAccessibleDescription('This document is under legal hold.')
    await user.click(apply)
    expect(props.onApply).not.toHaveBeenCalled()
  })
})

// B-I1: neither burn path refuses a declared record or a WORM lock on the server, and a hold placed
// through the compliance API never changes the lifecycle state: the band locks Apply itself.
describe('<RedactionBand> Apply on a document that may not change (B-I1)', () => {
  const apply = () => screen.getByRole('button', { name: 'Apply 1 redaction' })

  it.each([
    [
      'a declared record',
      () => vi.mocked(getRecordForDocument).mockResolvedValue({ id: 'r1', disposition_state: 'declared' } as RecordRow),
      "This document is a declared record, so it can't be redacted until its disposition.",
    ],
    [
      'a WORM lock',
      () => vi.mocked(getWormStatus).mockResolvedValue({ locked: true, worm_retain_until: '2030-01-01T00:00:00Z' }),
      "The stored file is WORM-locked, so this document can't be redacted.",
    ],
    [
      'a hold placed through the compliance API',
      () => vi.mocked(listActiveHolds).mockResolvedValue([{ id: 'h1', is_active: true } as LegalHold]),
      'This document is under legal hold.',
    ],
  ])('locks under %s, saying why', async (_name, arrange, reason) => {
    const user = userEvent.setup()
    arrange()
    const { props } = renderBand({ draftCount: 1 })
    await waitFor(() => expect(apply()).toHaveAccessibleDescription(reason))
    expect(apply()).toHaveAttribute('aria-disabled', 'true')
    await user.click(apply())
    expect(props.onApply).not.toHaveBeenCalled()
  })

  it('stays unavailable while that is being read', async () => {
    vi.mocked(getWormStatus).mockReturnValue(new Promise(() => {}))
    renderBand({ draftCount: 1 })
    await waitFor(() => expect(getWormStatus).toHaveBeenCalled())
    expect(apply()).toHaveAttribute('aria-disabled', 'true')
    expect(apply()).not.toHaveAccessibleDescription()
  })
})

// B-I2: the band burns the draft only; the queue's approved candidates would be left on the old
// version, still readable. So Apply waits until they are applied or rejected, and says so.
describe('<RedactionBand> Apply with approved candidates waiting in the queue (B-I2)', () => {
  it('locks Apply, saying to apply or reject them first', async () => {
    const user = userEvent.setup()
    const { props } = renderBand({ draftCount: 1, approvedWaiting: true })
    const apply = screen.getByRole('button', { name: 'Apply 1 redaction' })
    await waitFor(() =>
      expect(apply).toHaveAccessibleDescription(
        "Apply or reject the approved items in the review queue first: they aren't part of this redaction.",
      ),
    )
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    await user.click(apply)
    expect(props.onApply).not.toHaveBeenCalled()
  })
})

// B-C1: while drawn redaction is off (BB-410, DEF-14) the band offers no tool and no Apply, and its
// one line says why; the review queue in the Compliance tab is the way to redact.
describe('<RedactionBand> with drawn redaction off (B-C1)', () => {
  const OFF =
    'Draw area and Find & redact are turned off until the original version can be protected as well. Review the detected items in the Compliance tab.'

  it.each(['admin', 'member'])('offers a %s no tool and no Apply, and says why in the hint’s place', async (role) => {
    flags.drawn = false
    renderBand({ draftCount: 1 }, { role })
    await act(async () => {})
    expect(screen.getByText('Redaction mode.')).toBeInTheDocument()
    expect(screen.getByText(OFF)).toBeInTheDocument()
    expect(screen.queryByText('Draw a box over text or images to hide them, then review and apply.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Draw area' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find & redact' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Apply/ })).not.toBeInTheDocument()
    // Nothing is read for an Apply that is not offered.
    expect(getRecordForDocument).not.toHaveBeenCalled()
    expect(listActiveHolds).not.toHaveBeenCalled()
  })

  it('is the catalogue’s setting', async () => {
    const { CAPABILITIES } = await vi.importActual<typeof import('@/lib/capabilities')>('@/lib/capabilities')
    expect(CAPABILITIES['viewer.drawnRedaction']).toEqual({ enabled: false, backlog: 'BB-410' })
  })
})

describe('<RedactionBand> a burn that does not land', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('after two minutes warns, stays locked, and offers the explicit unlock', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { props } = renderBand({ draftCount: 1 })
    await user.click(screen.getByRole('button', { name: 'Start burn' }))
    expect(screen.queryByTestId('redaction-stalled')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    const stalled = "The redacted version hasn't appeared yet. The redaction may still be running, or it may have failed: check the document's activity before applying again."
    expect(notify.warning).toHaveBeenCalledWith(stalled)
    expect(screen.getByTestId('redaction-stalled')).toHaveTextContent(stalled)
    expect(screen.getByRole('button', { name: 'Apply 1 redaction' })).toHaveAttribute('aria-disabled', 'true')
    await user.click(screen.getByRole('button', { name: 'Unlock and try again' }))
    expect(props.onUnlock).toHaveBeenCalledTimes(1)
  })
})

describe('<RedactionBand> in Arabic', () => {
  it('speaks Arabic, with the plural of the count', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    renderBand({ draftCount: 2 }, { dir: 'rtl' })
    expect(screen.getByText('وضع التنقيح.')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'تحديد منطقة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تطبيق تنقيحين' })).toBeInTheDocument()
  })
})

describe('<RedactionBand> accessibility', () => {
  it('has no axe violations in light, dark and RTL, on a plain and on a rotated page', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const page of [fakePage(), fakePage(612, 792, 90)]) {
      for (const mode of AXE_MODES) {
        if (mode === 'rtl') await i18n.changeLanguage('ar')
        const r = renderInViewer(
          inMode(
            <PdfContext.Provider value={pdfState(pagedPdf([page]))}>
              <RedactionBurnProvider documentId="d1">
                <RedactionBand drawing={false} onToggleDraw={vi.fn()} findOpen={false} onToggleFind={vi.fn()} draftCount={1} onApply={vi.fn()} onUnlock={vi.fn()} />
              </RedactionBurnProvider>
            </PdfContext.Provider>,
            mode,
          ),
          { role: 'admin', state: { mode: 'redact' }, dir: mode === 'rtl' ? 'rtl' : 'ltr' },
        )
        await waitFor(() => expect(r.container.querySelectorAll('button')).toHaveLength(3))
        await expectNoAxeViolations(r.container)
        r.unmount()
        await i18n.changeLanguage('en')
      }
    }
  })
})

describe('Find & redact', () => {
  it('skips matches on rotated pages, and says how many it left', async () => {
    const user = userEvent.setup()
    serveOcr([ocrPage(1, 'SSN 1', [[0, 3, 72]]), ocrPage(2, 'SSN 2', [[0, 3, 72]])])
    renderInViewer(<RedactionHarness pdf={pdfState(pagedPdf([fakePage(), fakePage(612, 792, 90)]))} />, {
      role: 'admin',
      state: { mode: 'redact', tab: 'compliance' },
    })
    const find = await screen.findByRole('button', { name: 'Find & redact' })
    await waitFor(() => expect(find).not.toHaveAttribute('aria-disabled'))
    await user.click(find)
    await user.type(screen.getByLabelText('Find in document'), 'SSN')
    await user.click(await screen.findByRole('button', { name: 'Mark 2' }))

    await waitFor(() => expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"find"}]'))
    expect(notify.warning).toHaveBeenCalledTimes(1)
    expect(notify.warning).toHaveBeenCalledWith(
      "1 match wasn't marked: its page is rotated or cropped, or its place on the page isn't known.",
      undefined,
    )
    expect(screen.getByRole('button', { name: 'Apply 1 redaction' })).not.toHaveAttribute('aria-disabled')
  })

  it('marks every match on plain pages once, and does not mark the same place twice', async () => {
    const user = userEvent.setup()
    serveOcr([ocrPage(1, 'SSN 1', [[0, 3, 72]]), ocrPage(2, 'SSN 2', [[0, 3, 72]])])
    renderInViewer(<RedactionHarness pdf={pdfState(pagedPdf([fakePage(), fakePage()]))} />, {
      role: 'admin',
      state: { mode: 'redact', tab: 'compliance' },
    })
    const find = await screen.findByRole('button', { name: 'Find & redact' })
    await waitFor(() => expect(find).not.toHaveAttribute('aria-disabled'))
    await user.click(find)
    await user.type(screen.getByLabelText('Find in document'), 'SSN')
    const mark = await screen.findByRole('button', { name: 'Mark 2' })
    await user.click(mark)
    await waitFor(() =>
      expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"find"},{"page":2,"source":"find"}]'),
    )
    await user.click(mark)
    await act(async () => {})
    expect(screen.getByTestId('harness-draft')).toHaveTextContent('[{"page":1,"source":"find"},{"page":2,"source":"find"}]')
    expect(notify.warning).not.toHaveBeenCalled()
  })

  it('says the bar stopped at 1,000 matches, so some may be left', async () => {
    const user = userEvent.setup()
    const words: Array<[number, number, number]> = Array.from({ length: 1000 }, (_, i) => [2 * i, 2 * i + 1, i * 0.5])
    serveOcr([ocrPage(1, 'a', [[0, 1, 72]]), ocrPage(2, Array.from({ length: 1000 }, () => 'a').join(' '), words)])
    renderInViewer(<RedactionHarness pdf={pdfState(pagedPdf([fakePage(), fakePage()]))} />, {
      role: 'admin',
      state: { mode: 'redact', tab: 'compliance' },
    })
    const find = await screen.findByRole('button', { name: 'Find & redact' })
    await waitFor(() => expect(find).not.toHaveAttribute('aria-disabled'))
    await user.click(find)
    await user.type(screen.getByLabelText('Find in document'), 'a')
    await user.click(await screen.findByRole('button', { name: /^Mark .*1,000\+/ }))
    await waitFor(() => expect(notify.warning).toHaveBeenCalledTimes(1))
    expect(notify.warning).toHaveBeenCalledWith('The first 1,000 matches were marked. If there are more, narrow the search to mark the rest.')
    expect(await screen.findByRole('button', { name: 'Apply 1,000 redactions' })).toBeInTheDocument()
  })
})
