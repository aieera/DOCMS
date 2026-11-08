import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'

vi.mock('@/api/ocr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/ocr')>()),
  getOCR: vi.fn(),
}))

import { getOCR, type OCRPage } from '@/api/ocr'
import { FAILED_PDF, LOADING_PDF, PdfContext, type PdfState } from '../pdfHooks'
import { typeCapsOf } from '../typeCaps'
import type { FindSource } from '../useDocumentFind'
import { useFindSource } from '../useFindSource'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

function ocrPage(n: number, text: string, corrected?: string): OCRPage {
  return {
    id: `p${n}`,
    version_id: 'v1',
    page_number: n,
    text_content: text,
    corrected_text: corrected,
    confidence: 0.9,
    bounding_boxes: [],
    created_at: '2026-01-05T09:00:00Z',
  } as OCRPage
}

// The source the hook last returned; effects have run by the time a render returns.
let seen: FindSource | null | undefined
function Probe({ flavour }: { flavour?: 'find' | 'redact' }) {
  const source = useFindSource(flavour)
  useEffect(() => {
    seen = source
  })
  return <p data-testid="kind">{source ? source.kind : 'none'}</p>
}

function show(opts: RenderInViewerOptions = {}, flavour?: 'find' | 'redact') {
  return renderInViewer(<Probe flavour={flavour} />, opts)
}

function show_with_pdf(pdf: PdfState, opts: RenderInViewerOptions = {}) {
  return renderInViewer(
    <PdfContext.Provider value={pdf}>
      <Probe />
    </PdfContext.Provider>,
    opts,
  )
}

function stubStoredFetch(text: string) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'text/plain' }),
    text: async () => text,
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  seen = undefined
  vi.mocked(getOCR).mockReset()
  vi.mocked(getOCR).mockResolvedValue({
    status: 'completed',
    total_pages: 3,
    avg_confidence: 0.9,
    pages: [ocrPage(1, 'engine one', 'corrected one'), ocrPage(3, 'engine three')],
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useFindSource, a PDF', () => {
  it('searches the PDF itself in the preview of the original, and reads no OCR', () => {
    show({ copy: 'original' })
    expect(seen).toEqual({ kind: 'pdf', versionId: 'v1' })
    expect(getOCR).not.toHaveBeenCalled()
  })

  it('has no source while the copy is being decided, so nothing is read from the original too early', () => {
    show({ copy: null })
    expect(seen).toBeNull()
  })

  it('searches the OCR text for the watermarked copy, which is an image: navigation only', async () => {
    show({ copy: 'watermarked', wm: { status: 'ready', pageCount: 3 } })
    expect(seen).toBeNull() // until OCR answers
    await waitFor(() => expect(seen).not.toBeNull())
    expect(seen).toEqual({
      kind: 'ocr',
      navOnly: true,
      // by page number, a gap an empty page, a correction in place of the engine text
      pages: ['corrected one', '', 'engine three'],
    })
    expect(getOCR).toHaveBeenCalledWith('d1', 'v1')
  })

  it('searches the displayed OCR text in Text mode', async () => {
    show({ state: { mode: 'text' } })
    await waitFor(() => expect(seen).not.toBeNull())
    expect(seen).toEqual({ kind: 'ocr', navOnly: false, pages: ['corrected one', '', 'engine three'] })
  })

  it('searches the text as the engine read it when redacting, which is what the word boxes index (PF-11)', async () => {
    show({ copy: 'original', state: { mode: 'redact' } }, 'redact')
    await waitFor(() => expect(seen).not.toBeNull())
    expect(seen).toEqual({ kind: 'ocr-raw', pages: ['engine one', '', 'engine three'] })
  })

  // A-M4: a text that cannot be had is a source of its own, so the bar can say so.
  it('says the text is unavailable if the OCR text could not be read', async () => {
    vi.mocked(getOCR).mockRejectedValue(new Error('down'))
    show({ state: { mode: 'text' } })
    expect(seen).toBeNull() // still on its way
    await waitFor(() => expect(seen).toEqual({ kind: 'unavailable' }))
  })

  it('says so for the watermarked copy and for Find & redact too, which read the same OCR text', async () => {
    vi.mocked(getOCR).mockRejectedValue(new Error('down'))
    const wm = show({ copy: 'watermarked', wm: { status: 'ready', pageCount: 3 } })
    await waitFor(() => expect(seen).toEqual({ kind: 'unavailable' }))
    wm.unmount()
    seen = undefined
    show({ copy: 'original', state: { mode: 'redact' } }, 'redact')
    await waitFor(() => expect(seen).toEqual({ kind: 'unavailable' }))
  })

  it('keeps the OCR text it has when a later reading fails', async () => {
    const r = show({ state: { mode: 'text' } })
    await waitFor(() => expect(seen).toMatchObject({ kind: 'ocr' }))
    vi.mocked(getOCR).mockRejectedValue(new Error('down'))
    await r.client.invalidateQueries({ queryKey: ['ocr'] })
    await new Promise((res) => setTimeout(res, 20))
    expect(seen).toMatchObject({ kind: 'ocr' })
  })

  it('says the text is unavailable if the PDF could not be opened', () => {
    show_with_pdf(FAILED_PDF, { copy: 'original' })
    expect(seen).toEqual({ kind: 'unavailable' })
  })

  it('is not unavailable while the PDF is still loading', () => {
    show_with_pdf(LOADING_PDF, { copy: 'original' })
    expect(seen).toEqual({ kind: 'pdf', versionId: 'v1' })
  })

  it('has no source for a document with no file', () => {
    show({ doc: { current_version_id: undefined }, caps: typeCapsOf('application/pdf', undefined, false) })
    expect(seen).toBeNull()
  })

  it('gives the same source back while nothing it is made of changes', async () => {
    const r = show({ state: { mode: 'text' } })
    await waitFor(() => expect(seen).not.toBeNull())
    const first = seen
    r.rerender(<Probe />)
    expect(seen).toBe(first)
  })
})

describe('useFindSource, other types', () => {
  it('has nothing to find in a type that offers no find', () => {
    show({ caps: typeCapsOf('video/mp4'), doc: { mime_type: 'video/mp4' }, state: { mode: 'text' } })
    expect(seen).toBeNull()
  })

  it('searches an image through its OCR text, in Text mode only', async () => {
    const caps = typeCapsOf('image/png')
    show({ caps, doc: { mime_type: 'image/png' } })
    expect(seen).toBeNull()
    expect(getOCR).not.toHaveBeenCalled()

    show({ caps, doc: { mime_type: 'image/png' }, state: { mode: 'text' } })
    await waitFor(() => expect(seen).toMatchObject({ kind: 'ocr', navOnly: false }))
  })

  it('has no redaction find for a type that only has a queue', () => {
    show({ caps: typeCapsOf('image/png'), doc: { mime_type: 'image/png' } }, 'redact')
    expect(seen).toBeNull()
  })

  it('searches the stored file for a text document in Text mode, as one page', async () => {
    const fetchMock = stubStoredFetch('line one\nline two')
    show({ caps: typeCapsOf('text/plain'), doc: { mime_type: 'text/plain' }, state: { mode: 'text' } })
    expect(seen).toBeNull() // until the file arrives
    await waitFor(() => expect(seen).toEqual({ kind: 'text', pages: ['line one\nline two'] }))
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/documents/d1/versions/v1/download', { credentials: 'include' })
    expect(getOCR).not.toHaveBeenCalled()
  })

  it('says the text is unavailable if the stored file could not be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, headers: new Headers(), text: async () => '' })))
    show({ caps: typeCapsOf('text/plain'), doc: { mime_type: 'text/plain' }, state: { mode: 'text' } })
    expect(seen).toBeNull()
    await waitFor(() => expect(seen).toEqual({ kind: 'unavailable' }))
  })

  it('does not fetch the stored file before Text mode', () => {
    const fetchMock = stubStoredFetch('x')
    show({ caps: typeCapsOf('text/plain'), doc: { mime_type: 'text/plain' } })
    expect(seen).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('kind')).toHaveTextContent('none')
  })
})
