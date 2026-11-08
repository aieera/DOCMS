import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import type { ReactNode } from 'react'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced. The
// Document stand-in renders its children, reports the page count the test sets, and the Page
// stand-in shows which page it was asked for.
const pdf = vi.hoisted(() => ({ numPages: 5, options: undefined as unknown }))
vi.mock('react-pdf', async () => {
  const { createElement, useEffect } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' } },
    Document: ({
      children,
      onLoadSuccess,
      options,
    }: {
      children: ReactNode
      onLoadSuccess?: (d: { numPages: number }) => void
      options?: unknown
    }) => {
      pdf.options = options
      useEffect(() => {
        onLoadSuccess?.({ numPages: pdf.numPages })
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])
      return createElement('div', { 'data-testid': 'pdf-document' }, children)
    },
    Page: (p: { pageNumber: number }) => createElement('div', { 'data-testid': 'pdf-page', 'data-page': p.pageNumber }),
  }
})

import type { OCRPage } from '@/api/ocr'
import arCommon from '../../../../public/locales/ar/common.json'
import arDocuments from '../../../../public/locales/ar/documents.json'
import { PDF_OPTIONS } from '../document/pdfHooks'
import { PDFLayoutViewer } from '../PDFLayoutViewer'

beforeEach(() => {
  pdf.numPages = 5
  pdf.options = undefined
})

function ocrPage(n: number, boxes: unknown[]): OCRPage {
  return { id: `p${n}`, version_id: 'v1', page_number: n, text_content: '', confidence: 0.9, bounding_boxes: boxes, created_at: '' }
}
const box = (text = 'Alpha') => ({ x1: 10, y1: 10, x2: 100, y2: 30, text, confidence: 0.9 })

describe('PDFLayoutViewer, untrusted content', () => {
  it('loads its document with the viewer pdf.js options: no eval, no background fetch, same-origin assets', () => {
    render(<PDFLayoutViewer url="u" pages={[]} page={1} />)
    expect(pdf.options).toBe(PDF_OPTIONS)
    expect(pdf.options).toMatchObject({ isEvalSupported: false, disableAutoFetch: true, cMapUrl: '/pdfjs/cmaps/' })
  })
})

describe('PDFLayoutViewer, its words', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('counts the lines of the page it shows, singular and plural', () => {
    const pages = [ocrPage(1, [box()]), ocrPage(2, [box(), box()]), ocrPage(3, [])]
    const { rerender } = render(<PDFLayoutViewer url="u" pages={pages} page={1} />)
    expect(screen.getByText('1 line detected')).toBeInTheDocument()
    rerender(<PDFLayoutViewer url="u" pages={pages} page={2} />)
    expect(screen.getByText('2 lines detected')).toBeInTheDocument()
    rerender(<PDFLayoutViewer url="u" pages={pages} page={3} />)
    expect(screen.getByText('No layout boxes on this page (text-PDF fast path or empty page)')).toBeInTheDocument()
  })

  it('names a box by its text and confidence', () => {
    render(<PDFLayoutViewer url="u" pages={[ocrPage(1, [box('Alpha')])]} page={1} />)
    const [button] = screen.getAllByRole('button')
    expect(button.getAttribute('title')).toBe('\u2068Alpha\u2069\n90.0% confidence')
  })

  it('reads in Arabic, with the six plural forms of the line count', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    const pages = [ocrPage(1, []), ocrPage(2, [box()]), ocrPage(3, [box(), box()])]
    const { rerender } = render(<PDFLayoutViewer url="u" pages={pages} page={3} />)
    expect(screen.getByText('اكتُشف سطران')).toBeInTheDocument()
    expect(screen.getByLabelText('الأسطر')).toBeInTheDocument()
    rerender(<PDFLayoutViewer url="u" pages={pages} page={2} />)
    expect(screen.getByText('اكتُشف سطر واحد')).toBeInTheDocument()
    rerender(<PDFLayoutViewer url="u" pages={pages} page={1} />)
    expect(screen.getByText(/^لا توجد مربعات تخطيط/)).toBeInTheDocument()
  })
})

describe('PDFLayoutViewer, controlled by page', () => {
  it('draws the page it is given and has no pager of its own', () => {
    render(<PDFLayoutViewer url="u" pages={[]} page={3} onPageChange={vi.fn()} />)
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '3')
    expect(screen.queryByRole('button', { name: /next/i })).toBeNull()
    // The pager buttons carry no name today, so the count text is what shows it is gone.
    expect(screen.queryByText('3 / 5')).toBeNull()
  })

  it('follows the page when the parent changes it', () => {
    const { rerender } = render(<PDFLayoutViewer url="u" pages={[]} page={1} onPageChange={vi.fn()} />)
    rerender(<PDFLayoutViewer url="u" pages={[]} page={4} onPageChange={vi.fn()} />)
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '4')
  })

  it('asks the parent for the last page when the one it was given is past the end', () => {
    pdf.numPages = 2
    const onPageChange = vi.fn()
    render(<PDFLayoutViewer url="u" pages={[]} page={3} onPageChange={onPageChange} />)
    expect(onPageChange).toHaveBeenCalledWith(2)
  })

  it('does not ask for a change while the page is within the document', () => {
    const onPageChange = vi.fn()
    render(<PDFLayoutViewer url="u" pages={[]} page={5} onPageChange={onPageChange} />)
    expect(onPageChange).not.toHaveBeenCalled()
  })
})

describe('PDFLayoutViewer, uncontrolled', () => {
  it('keeps its own pager and opens on initialPage', async () => {
    const user = userEvent.setup()
    const onPageChange = vi.fn()
    render(<PDFLayoutViewer url="u" pages={[]} initialPage={2} onPageChange={onPageChange} />)
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '2')
    expect(screen.getByText('2 / 5')).toBeInTheDocument()
    // The two pager buttons are icon-only: previous, then next.
    const [, next] = screen.getAllByRole('button')
    await user.click(next)
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '3')
    expect(onPageChange).toHaveBeenCalledWith(3)
  })

  it('clamps an initial page past the end', () => {
    pdf.numPages = 2
    render(<PDFLayoutViewer url="u" pages={[]} initialPage={9} />)
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '2')
  })
})
