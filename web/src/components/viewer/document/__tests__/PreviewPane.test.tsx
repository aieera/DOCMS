// The original preview outside the viewer (Task 11): the translation viewer's left pane. A PDF is
// drawn by the viewer's own page canvas at zoom 100 with a pager of its own; an image, a text file
// and any other file are drawn by what the viewer already has (the stored-text view, the fallback
// card). It reads nothing from the viewer context, so it renders under a QueryClient alone.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced.
vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, unknown>) =>
      createElement('div', { 'data-testid': 'pdf-page', 'data-page': p.pageNumber, 'data-width': p.width }),
  }
})
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))
vi.mock('@/api/watermark', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/watermark')>()),
  getWatermarkStatus: vi.fn(),
}))
vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))
vi.mock('../StoredTextView', () => ({
  StoredTextView: (p: { documentId: string; versionId: string; mime: string; title: string }) => (
    <div data-testid="stub-stored-text">{`${p.documentId}/${p.versionId} ${p.mime} ${p.title}`}</div>
  ),
}))

import { pdfjs } from 'react-pdf'
import { getDownloadURL } from '@/api/documents'
import { getWatermarkStatus } from '@/api/watermark'
import { saveVersionFile } from '@/lib/download'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { PdfContext } from '../pdfHooks'
import { PreviewPane } from '../PreviewPane'
import { fakePdf, pdfState } from './pdfFakes'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

function pane(over: Partial<Parameters<typeof PreviewPane>[0]> = {}): ReactElement {
  return <PreviewPane documentId="d1" versionId="v1" mimeType="application/pdf" title="Contract.pdf" {...over} />
}

function renderPane(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function loadsPdf(numPages: number) {
  vi.mocked(pdfjs.getDocument).mockReturnValue({
    promise: Promise.resolve(fakePdf(numPages)),
    destroy: vi.fn(),
  } as never)
}

beforeEach(() => {
  vi.mocked(getDownloadURL).mockReset()
  vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://s/signed', expires_at: '' })
  vi.mocked(getWatermarkStatus).mockReset()
  vi.mocked(getWatermarkStatus).mockResolvedValue({ status: 'none', page_count: null, watermark_enabled: false })
  vi.mocked(saveVersionFile).mockReset()
  vi.mocked(saveVersionFile).mockResolvedValue(undefined)
  vi.mocked(pdfjs.getDocument).mockReset()
  loadsPdf(3)
})

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('<PreviewPane> PDF', () => {
  it('draws the original page when there is no watermarked copy, and turns pages with its own pager', async () => {
    const user = userEvent.setup()
    renderPane(pane())

    expect(await screen.findByTestId('pdf-page')).toHaveAttribute('data-page', '1')
    // Zoom 100 draws the page 560 px wide.
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '560')
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '2')
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '2')
  })

  it('has no pager for a one-page document', async () => {
    loadsPdf(1)
    renderPane(pane())
    expect(await screen.findByTestId('pdf-page')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument()
  })

  it('shows the watermarked copy when the server has one (the viewer default copy rule)', async () => {
    vi.mocked(getWatermarkStatus).mockResolvedValue({ status: 'ready', page_count: 3, watermark_enabled: true })
    renderPane(pane())

    const img = await screen.findByRole('img', { name: 'Page 1 of 3, watermarked copy' })
    expect(img).toHaveAttribute('src', expect.stringContaining('/documents/d1/versions/v1/wm/pages/1'))
    expect(screen.queryByTestId('pdf-page')).not.toBeInTheDocument()
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  })

  // The translation viewer opens over the document viewer, which already holds this version's
  // document: a second pdf.js load would download the whole file again (final review A-M1).
  it('draws from the viewer\'s document when it holds the same version, loading none of its own', async () => {
    const pdf = fakePdf(3)
    renderPane(<PdfContext.Provider value={pdfState(pdf, 'v1')}>{pane()}</PdfContext.Provider>)
    expect(await screen.findByTestId('pdf-page')).toHaveAttribute('data-page', '1')
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(pdfjs.getDocument).not.toHaveBeenCalled()
  })

  it('loads its own document when the viewer holds another version', async () => {
    renderPane(<PdfContext.Provider value={pdfState(fakePdf(7), 'v0')}>{pane()}</PdfContext.Provider>)
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    expect(pdfjs.getDocument).toHaveBeenCalledTimes(1)
    expect(pdfjs.getDocument).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://s/signed' }))
  })

  it('says the PDF could not be displayed when its signed URL cannot be fetched', async () => {
    vi.mocked(getDownloadURL).mockRejectedValue(new Error('403'))
    renderPane(pane())
    expect(await screen.findByTestId('preview-unavailable')).toBeInTheDocument()
  })
})

describe('<PreviewPane> other types', () => {
  it('draws an image from its signed URL, named by the title', async () => {
    renderPane(pane({ mimeType: 'image/png', title: 'Scan of the lease' }))
    const img = await screen.findByRole('img', { name: 'Scan of the lease' })
    expect(img).toHaveAttribute('src', 'https://s/signed')
  })

  it('says an image could not be loaded when its signed URL fails', async () => {
    vi.mocked(getDownloadURL).mockRejectedValue(new Error('403'))
    renderPane(pane({ mimeType: 'image/jpeg' }))
    expect(await screen.findByText("The image couldn't be loaded.")).toBeInTheDocument()
  })

  it('draws a text file with the stored-text view', () => {
    renderPane(pane({ mimeType: 'text/markdown', title: 'notes.md' }))
    expect(screen.getByTestId('stub-stored-text')).toHaveTextContent('d1/v1 text/markdown notes.md')
  })

  it('offers an Office file as the viewer does, with its Download bound to saveVersionFile and no editing', async () => {
    const user = userEvent.setup()
    renderPane(pane({ mimeType: DOCX, title: 'Budget.docx' }))

    expect(screen.getByTestId('preview-fallback')).toHaveTextContent('Budget.docx')
    expect(screen.getByText("Preview isn't available for this file type")).toBeInTheDocument()
    expect(screen.queryByText(/edit in browser/i)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'Budget.docx')
  })

  it('treats a file with no type as a file it cannot draw', () => {
    renderPane(pane({ mimeType: undefined, title: undefined }))
    expect(screen.getByTestId('preview-fallback')).toBeInTheDocument()
  })
})

describe('<PreviewPane> accessibility', () => {
  it('has no axe violations in light, dark and RTL (an image, and the fallback card)', async () => {
    await i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    for (const [mimeType, ready] of [['image/png', 'img'], [DOCX, 'preview-fallback']] as const) {
      for (const mode of AXE_MODES) {
        if (mode === 'rtl') await i18n.changeLanguage('ar')
        const r = renderPane(inMode(pane({ mimeType, title: 'File' }), mode))
        await waitFor(() => expect(ready === 'img' ? screen.getByRole('img') : screen.getByTestId(ready)).toBeInTheDocument())
        await expectNoAxeViolations(r.container)
        r.unmount()
        await i18n.changeLanguage('en')
      }
    }
  })
})
