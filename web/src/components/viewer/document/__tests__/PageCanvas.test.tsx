import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactElement, ReactNode } from 'react'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced, and the
// Page stand-in records the props it was given.
const page = vi.hoisted(() => ({ last: null as null | Record<string, any> }))
vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, any>) => {
      page.last = p
      return createElement('div', {
        'data-testid': 'pdf-page',
        'data-page': p.pageNumber,
        'data-width': p.width,
        'data-dpr': p.devicePixelRatio,
        'data-text-layer': String(p.renderTextLayer),
        'data-annotation-layer': String(p.renderAnnotationLayer),
      })
    },
  }
})

vi.mock('@/lib/download', () => ({ saveVersionFile: vi.fn() }))
vi.mock('@/api/documents', () => ({ getDownloadURL: vi.fn() }))

import { pdfjs } from 'react-pdf'
import { getDownloadURL } from '@/api/documents'
import { saveVersionFile } from '@/lib/download'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { PageCanvas } from '../PageCanvas'
import { PdfSourceProvider } from '../PdfSource'
import type { WatermarkInfo } from '../typeCaps'
import type { ViewerCopy } from '../viewerSearch'
import { cleanablePdf, deferred, fakePage, fakePdf } from './pdfFakes'

const getDocument = vi.mocked(pdfjs.getDocument)
const destroy = vi.fn()

const FAR = '2099-01-01T00:00:00Z'
// The canvas lives where the viewer has loaded the document and minted its signed URL: the query
// cache holds both, as the viewer's own queries leave them.
let client: QueryClient
function render(ui: ReactElement) {
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
}

type CanvasProps = Parameters<typeof PageCanvas>[0]

function props(over: Partial<CanvasProps> = {}): CanvasProps {
  return {
    documentId: 'd1',
    versionId: 'v1',
    page: 2,
    pageCount: 5,
    zoom: 100,
    copy: 'original' as ViewerCopy,
    wm: { status: 'none', pageCount: 0 } as WatermarkInfo,
    signedUrl: 'https://s/1',
    onCopyChange: vi.fn(),
    ...over,
  }
}

function canvas(over: Partial<CanvasProps> = {}): ReactElement {
  const p = props(over)
  return (
    <PdfSourceProvider url={p.signedUrl} versionId={p.versionId}>
      <PageCanvas {...p} />
    </PdfSourceProvider>
  )
}

function loads(pdf: unknown) {
  getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy } as never)
}

const originalDpr = window.devicePixelRatio

beforeEach(() => {
  getDocument.mockReset()
  destroy.mockReset()
  page.last = null
  loads(fakePdf(5))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(['document', 'd1'], { id: 'd1', title: 'Contract.pdf' })
  client.setQueryData(['download-url', 'd1', 'v1'], { url: 'https://s/1', expires_at: FAR })
  vi.mocked(saveVersionFile).mockReset()
  vi.mocked(saveVersionFile).mockResolvedValue(undefined)
  vi.mocked(getDownloadURL).mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'devicePixelRatio', { value: originalDpr, configurable: true })
})

describe('PageCanvas, original copy', () => {
  it('draws the page at 560 x zoom px inside a focusable region named for the page', async () => {
    render(canvas({ page: 2, pageCount: 5, zoom: 150, copy: 'original' }))
    const pdfPage = await screen.findByTestId('pdf-page')
    expect(pdfPage).toHaveAttribute('data-width', '840')
    expect(pdfPage).toHaveAttribute('data-page', '2')
    const region = screen.getByRole('region', { name: 'Page 2 of 5' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region).toHaveClass('bg-canvas', 'px-6', 'py-8', 'overflow-auto')
  })

  it('gives the frame the page width, a 4px radius, the spec shadow and an LTR wrapper', async () => {
    render(canvas({ zoom: 150 }))
    await screen.findByTestId('pdf-page')
    const frame = screen.getByTestId('page-frame')
    expect(frame).toHaveStyle({ width: '840px' })
    expect(frame.style.boxShadow).toContain('12px 32px -12px')
    expect(frame.className).toContain('rounded-[4px]')
    expect(frame.closest('[dir="ltr"]')).not.toBeNull()
  })

  it('renders the text layer but never the annotation layer, and caps the pixel ratio at 2', async () => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true })
    render(canvas())
    const pdfPage = await screen.findByTestId('pdf-page')
    expect(pdfPage).toHaveAttribute('data-dpr', '2')
    expect(pdfPage).toHaveAttribute('data-text-layer', 'true')
    expect(pdfPage).toHaveAttribute('data-annotation-layer', 'false')

  })

  it('uses the device pixel ratio as is when it is below the cap', async () => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.5, configurable: true })
    render(canvas())
    expect(await screen.findByTestId('pdf-page')).toHaveAttribute('data-dpr', '1.5')
  })

  it('hands the text renderer to the page, and draws the overlay over it', async () => {
    const textRenderer = vi.fn(() => 'x')
    render(canvas({ textRenderer, overlay: <div data-testid="overlay" /> }))
    await screen.findByTestId('pdf-page')
    expect(page.last?.customTextRenderer).toBe(textRenderer)
    expect(screen.getByTestId('page-frame')).toContainElement(screen.getByTestId('overlay'))
  })

  it('warms the next page, and nothing after the last one', async () => {
    const pdf = fakePdf(5)
    loads(pdf)
    const { unmount } = render(canvas({ page: 2 }))
    await screen.findByTestId('pdf-page')
    expect(pdf.getPage).toHaveBeenCalledWith(3)
    unmount()

    const last = fakePdf(5)
    loads(last)
    render(canvas({ page: 5 }))
    await screen.findByTestId('pdf-page')
    expect(last.getPage).not.toHaveBeenCalledWith(6)
  })

  // pdf.js keeps a drawn page's operator list and decoded images until `cleanup()`; react-pdf calls
  // it only before drawing the same page again. Left alone, a 300-page scan read front to back
  // holds a full-resolution bitmap per page (final review A-I3).
  it('releases a page’s decoded data when the reader turns away from it, and on leaving', async () => {
    const { pdf, pages } = cleanablePdf(5)
    loads(pdf)
    const { rerender, unmount } = render(canvas({ page: 2 }))
    await screen.findByTestId('pdf-page')
    expect(pages[1].cleanup).not.toHaveBeenCalled()

    rerender(canvas({ page: 3 }))
    await vi.waitFor(() => expect(pages[1].cleanup).toHaveBeenCalledTimes(1))
    expect(pages[2].cleanup).not.toHaveBeenCalled()

    unmount()
    await vi.waitFor(() => expect(pages[2].cleanup).toHaveBeenCalledTimes(1))
    // The warmed next page was only fetched, never drawn: nothing of it to release.
    expect(pages[3].cleanup).not.toHaveBeenCalled()
  })

  it('ignores a page that cannot be read when it releases it (a destroyed document)', async () => {
    const { pdf } = cleanablePdf(5)
    loads(pdf)
    const { rerender } = render(canvas({ page: 2 }))
    await screen.findByTestId('pdf-page')
    pdf.getPage.mockRejectedValue(new Error('Worker was destroyed'))
    rerender(canvas({ page: 3 }))
    await act(async () => {})
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
  })

  it('ignores a page that throws at the call when it releases it (pdf.js after destroy)', async () => {
    const { pdf } = cleanablePdf(5)
    loads(pdf)
    const { unmount } = render(canvas({ page: 2 }))
    await screen.findByTestId('pdf-page')
    pdf.getPage.mockImplementation((() => {
      throw new TypeError("Cannot read properties of null (reading 'sendWithPromise')")
    }) as never)
    // Leaving releases the drawn page; the document is gone, and the release says nothing.
    expect(() => unmount()).not.toThrow()
    expect(pdf.getPage).toHaveBeenCalledWith(2)
  })

  it('ignores a warm-up that fails', async () => {
    const pdf = fakePdf(5, fakePage())
    pdf.getPage.mockImplementation(async (n: number) => {
      if (n === 3) throw new Error('nope')
      return fakePage()
    })
    loads(pdf)
    render(canvas({ page: 2 }))
    expect(await screen.findByTestId('pdf-page')).toBeInTheDocument()
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
  })

  it('bridges a zoom change with a CSS scale, and re-renders at the new width 120 ms later', async () => {
    vi.useFakeTimers()
    const { rerender } = render(canvas({ zoom: 100 }))
    await act(async () => {})
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '560')

    rerender(canvas({ zoom: 200 }))
    expect(screen.getByTestId('page-frame')).toHaveStyle({ width: '1120px' })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '560')
    expect(screen.getByTestId('page-scale').style.transform).toBe('scale(2)')

    act(() => {
      vi.advanceTimersByTime(119)
    })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '560')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '1120')
    expect(screen.getByTestId('page-scale').style.transform).toBe('')
  })

  it('uses the latest zoom when it changes twice inside the delay', async () => {
    vi.useFakeTimers()
    const { rerender } = render(canvas({ zoom: 100 }))
    await act(async () => {})
    rerender(canvas({ zoom: 125 }))
    act(() => {
      vi.advanceTimersByTime(100)
    })
    rerender(canvas({ zoom: 150 }))
    act(() => {
      vi.advanceTimersByTime(119)
    })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '560')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '840')
  })

  it('fits the page to a narrow canvas up to 100%, and lets zoom scroll beyond it', async () => {
    vi.useFakeTimers()
    let observed: ((entries: unknown[]) => void) | null = null
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: (entries: unknown[]) => void) {
          observed = cb
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    const { rerender } = render(canvas({ zoom: 100 }))
    await act(async () => {})
    act(() => {
      observed?.([{ contentRect: { width: 400 } }])
    })
    expect(screen.getByTestId('page-frame')).toHaveStyle({ width: '400px' })
    act(() => {
      vi.advanceTimersByTime(120)
    })
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-width', '400')
    expect(screen.getByTestId('page-frame').className).toContain('max-w-full')

    rerender(canvas({ zoom: 150 }))
    act(() => {
      observed?.([{ contentRect: { width: 400 } }])
    })
    expect(screen.getByTestId('page-frame')).toHaveStyle({ width: '840px' })
    expect(screen.getByTestId('page-frame').className).not.toContain('max-w-full')
  })

  it('gives the frame the page aspect ratio once the geometry is known', async () => {
    loads(fakePdf(5, fakePage(600, 300)))
    render(canvas())
    await screen.findByTestId('pdf-page')
    await act(async () => {})
    expect(screen.getByTestId('page-frame').style.aspectRatio.replace(/\s/g, '')).toBe('600/300')
  })
})

describe('PageCanvas, preparing and failing', () => {
  it('says "Preparing preview…" while the copy is still being decided', () => {
    render(canvas({ copy: null }))
    expect(screen.getByTestId('pdf-preview-resolving')).toHaveTextContent('Preparing preview…')
    expect(screen.getByTestId('preview-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('pdf-page')).toBeNull()
  })

  it('says "Preparing preview…" while the signed URL is still being fetched', () => {
    render(canvas({ signedUrl: null }))
    expect(screen.getByTestId('preview-loading')).toHaveTextContent('Preparing preview…')
    expect(getDocument).not.toHaveBeenCalled()
  })

  it('says "Applying watermark…" with a way back to the original while the copy renders', async () => {
    const onCopyChange = vi.fn()
    render(canvas({ copy: 'watermarked', wm: { status: 'processing', pageCount: 0 }, onCopyChange }))
    const processing = screen.getByTestId('wm-preview-processing')
    expect(processing).toHaveTextContent('Applying watermark…')
    await userEvent.click(within(processing).getByRole('button', { name: 'Show original' }))
    expect(onCopyChange).toHaveBeenCalledWith('original')
  })

  it('shows the original while the watermark processes if the original is what was asked for', async () => {
    render(canvas({ copy: 'original', wm: { status: 'processing', pageCount: 0 } }))
    expect(await screen.findByTestId('pdf-page')).toBeInTheDocument()
    expect(screen.queryByTestId('wm-preview-processing')).toBeNull()
  })

  it('falls back to the original when the watermarked copy is asked for but does not exist', async () => {
    render(canvas({ copy: 'watermarked', wm: { status: 'failed', pageCount: 0 } }))
    expect(await screen.findByTestId('pdf-page')).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('says the PDF could not be displayed, with a way to open or download it, when pdf.js fails', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    render(canvas())
    const unavailable = await screen.findByTestId('preview-unavailable')
    expect(unavailable).toHaveTextContent("This PDF couldn't be displayed")
    expect(within(unavailable).getByRole('button', { name: 'Open in new tab' })).toBeInTheDocument()
    expect(within(unavailable).getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(screen.queryByTestId('pdf-page')).toBeNull()
  })

  // Both ways out go where every other one in the viewer goes (final review A-I5): the file is
  // saved through saveVersionFile, named by the document's title (decrypt-stream sends none), and
  // the tab opens on a signed URL that has not expired. No link holds the cached URL.
  it('saves the file through saveVersionFile, named by the document title', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    const user = userEvent.setup()
    const { container } = render(canvas())
    const unavailable = await screen.findByTestId('preview-unavailable')
    expect(container.querySelectorAll('a[href]')).toHaveLength(0)
    await user.click(within(unavailable).getByRole('button', { name: 'Download' }))
    expect(saveVersionFile).toHaveBeenCalledTimes(1)
    expect(saveVersionFile).toHaveBeenCalledWith('d1', 'v1', 'Contract.pdf')
  })

  it('opens the file in a new tab inside the click while the signed URL is fresh', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const user = userEvent.setup()
    render(canvas())
    const unavailable = await screen.findByTestId('preview-unavailable')
    await user.click(within(unavailable).getByRole('button', { name: 'Open in new tab' }))
    expect(open).toHaveBeenCalledWith('https://s/1', '_blank', 'noopener,noreferrer')
    expect(getDownloadURL).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('sends the new tab to a fresh signed URL when the cached one has expired', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    client.setQueryData(['download-url', 'd1', 'v1'], { url: 'https://s/1', expires_at: '2020-01-01T00:00:00Z' })
    vi.mocked(getDownloadURL).mockResolvedValue({ url: 'https://s/fresh', expires_at: FAR })
    const tab = { opener: window as unknown, location: { replace: vi.fn() }, close: vi.fn() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    const user = userEvent.setup()
    render(canvas())
    const unavailable = await screen.findByTestId('preview-unavailable')
    await user.click(within(unavailable).getByRole('button', { name: 'Open in new tab' }))
    expect(open).toHaveBeenCalledWith('', '_blank')
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith('https://s/fresh'))
    expect(tab.opener).toBeNull()
    open.mockRestore()
  })

  it('says the same when a page fails to render', async () => {
    render(canvas())
    await screen.findByTestId('pdf-page')
    act(() => {
      page.last?.onRenderError?.(new Error('render'))
    })
    expect(screen.getByTestId('preview-unavailable')).toHaveTextContent("This PDF couldn't be displayed")
  })

  it('gives up when nothing has rendered after 12 seconds', async () => {
    vi.useFakeTimers()
    render(canvas())
    await act(async () => {})
    expect(screen.getByTestId('pdf-page')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(11_999)
    })
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByTestId('preview-unavailable')).toHaveTextContent("This PDF couldn't be displayed")
  })

  // decrypt-stream has no Range support, so a large PDF downloads whole before its first page can
  // render: the 12 s watch starts once the document is there. A load that stalls is the PDF
  // source's failure to report (PdfSource.test.tsx), not this clock's (final review A-I2).
  it('keeps saying "Preparing preview…" past 12 seconds while the document is still downloading', async () => {
    vi.useFakeTimers()
    getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy } as never)
    render(canvas())
    await act(async () => {})
    act(() => {
      vi.advanceTimersByTime(15_000)
    })
    expect(screen.getByTestId('preview-loading')).toBeInTheDocument()
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
  })

  it('starts the 12 seconds when the document arrives, not when the load started', async () => {
    vi.useFakeTimers()
    const late = deferred<unknown>()
    getDocument.mockReturnValue({ promise: late.promise, destroy } as never)
    render(canvas())
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    await act(async () => {
      late.resolve(fakePdf(5))
    })
    expect(screen.getByTestId('pdf-page')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(11_999)
    })
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByTestId('preview-unavailable')).toBeInTheDocument()
  })

  it('does not give up once the page has rendered', async () => {
    vi.useFakeTimers()
    render(canvas())
    await act(async () => {})
    act(() => {
      page.last?.onRenderSuccess?.({})
    })
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
    expect(screen.getByTestId('pdf-page')).toBeInTheDocument()
  })

  it('tries the next page afresh after one gave up', async () => {
    vi.useFakeTimers()
    const { rerender } = render(canvas({ page: 2 }))
    await act(async () => {})
    act(() => {
      vi.advanceTimersByTime(12_000)
    })
    expect(screen.getByTestId('preview-unavailable')).toBeInTheDocument()

    rerender(canvas({ page: 3 }))
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
    expect(screen.getByTestId('pdf-page')).toHaveAttribute('data-page', '3')
  })

  it('keeps the region named for the page while it shows a failure', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    render(canvas({ page: 4, pageCount: 9 }))
    await screen.findByTestId('preview-unavailable')
    expect(screen.getByRole('region', { name: 'Page 4 of 9' })).toBeInTheDocument()
  })
})

describe('PageCanvas, watermarked copy', () => {
  const watermarked = (over: Partial<CanvasProps> = {}) =>
    canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 }, page: 2, ...over })

  it('draws the server-rendered page image with its own description', () => {
    render(watermarked())
    const img = screen.getByRole('img', { name: 'Page 2 of 5, watermarked copy' })
    expect(img).toHaveAttribute('src', '/api/v1/documents/d1/versions/v1/wm/pages/2')
    expect(screen.queryByTestId('pdf-page')).toBeNull()
    expect(screen.getByRole('region', { name: 'Page 2 of 5' })).toHaveAttribute('tabindex', '0')
  })

  it('sizes the image to the same page frame', () => {
    render(watermarked({ zoom: 150 }))
    expect(screen.getByTestId('page-frame')).toHaveStyle({ width: '840px' })
    expect(screen.getByTestId('wm-page')).toHaveStyle({ width: '840px' })
  })

  it('says the page could not be loaded, and loads it again on Retry', async () => {
    const user = userEvent.setup()
    render(watermarked())
    const img = screen.getByRole('img')
    fireEvent.error(img)
    expect(screen.getByText("Page 2 couldn't be loaded")).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    const again = screen.getByRole('img')
    expect(again).toBeInTheDocument()
    expect(again).not.toBe(img)
    expect(screen.queryByText("Page 2 couldn't be loaded")).toBeNull()
  })

  it('forgets a failure when the page changes', () => {
    const { rerender } = render(watermarked({ page: 2 }))
    fireEvent.error(screen.getByRole('img'))
    expect(screen.getByText("Page 2 couldn't be loaded")).toBeInTheDocument()
    rerender(watermarked({ page: 3 }))
    expect(screen.getByRole('img', { name: 'Page 3 of 5, watermarked copy' })).toBeInTheDocument()
  })

  it('prefetches the next page image, and nothing after the last page', () => {
    const requested: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        set src(v: string) {
          requested.push(v)
        }
      },
    )
    const { rerender } = render(watermarked({ page: 2 }))
    expect(requested).toEqual(['/api/v1/documents/d1/versions/v1/wm/pages/3'])
    rerender(watermarked({ page: 5 }))
    expect(requested).toHaveLength(1)
  })
})

describe('PageCanvas, a refreshed signed URL', () => {
  it('keeps the page, the frame and the overlay mounted while the new document loads', async () => {
    const refreshed = deferred<unknown>()
    getDocument
      .mockReturnValueOnce({ promise: Promise.resolve(fakePdf(5)), destroy } as never)
      .mockReturnValueOnce({ promise: refreshed.promise, destroy } as never)
    const overlay = <div data-testid="overlay" />
    const { rerender } = render(canvas({ signedUrl: 'https://s/1?sig=a', overlay }))
    const first = await screen.findByTestId('pdf-page')
    const frame = screen.getByTestId('page-frame')
    const mark = screen.getByTestId('overlay')

    rerender(canvas({ signedUrl: 'https://s/1?sig=b', overlay }))
    expect(screen.getByTestId('pdf-page')).toBe(first)
    expect(screen.getByTestId('page-frame')).toBe(frame)
    expect(screen.getByTestId('overlay')).toBe(mark)
    expect(screen.queryByTestId('preview-loading')).toBeNull()
    expect(destroy).not.toHaveBeenCalled()

    await act(async () => {
      refreshed.resolve(fakePdf(5))
    })
    expect(screen.getByTestId('page-frame')).toBe(frame)
    expect(screen.getByTestId('overlay')).toBe(mark)
    expect(screen.getByTestId('pdf-page')).toBeInTheDocument()
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it('does not carry a failure over to the reloaded document', async () => {
    getDocument
      .mockReturnValueOnce({ promise: Promise.resolve(fakePdf(5)), destroy } as never)
      .mockReturnValueOnce({ promise: Promise.resolve(fakePdf(5)), destroy } as never)
    const { rerender } = render(canvas({ signedUrl: 'https://s/1?sig=a' }))
    await screen.findByTestId('pdf-page')
    act(() => {
      page.last?.onRenderError?.(new Error('render'))
    })
    expect(screen.getByTestId('preview-unavailable')).toBeInTheDocument()

    rerender(canvas({ signedUrl: 'https://s/1?sig=b' }))
    expect(await screen.findByTestId('pdf-page')).toBeInTheDocument()
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
  })
})

describe('PageCanvas, when the source or the status cannot be used', () => {
  it('says the PDF cannot be displayed, with no links, when the signed URL could not be fetched', () => {
    render(canvas({ signedUrl: null, sourceFailed: true }))
    const unavailable = screen.getByTestId('preview-unavailable')
    expect(unavailable).toHaveTextContent("This PDF couldn't be displayed")
    expect(within(unavailable).queryByRole('link')).toBeNull()
    expect(screen.queryByTestId('preview-loading')).toBeNull()
    expect(getDocument).not.toHaveBeenCalled()
  })

  it('still draws the watermarked copy when the signed URL could not be fetched (it does not use it)', () => {
    render(canvas({ signedUrl: null, sourceFailed: true, copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }))
    expect(screen.getByRole('img', { name: 'Page 2 of 5, watermarked copy' })).toBeInTheDocument()
    expect(screen.queryByTestId('preview-unavailable')).toBeNull()
  })

  it('never draws the original while the watermark status is loading, whatever copy was passed', async () => {
    for (const copy of ['original', 'watermarked'] as const) {
      const { unmount } = render(canvas({ copy, wm: { status: 'loading', pageCount: 0 } }))
      await act(async () => {})
      expect(screen.getByTestId('pdf-preview-resolving')).toHaveTextContent('Preparing preview…')
      expect(screen.queryByTestId('pdf-page')).toBeNull()
      unmount()
    }
  })

  it('announces the states: status while preparing and applying the watermark, alert when it cannot display', () => {
    const preparing = render(canvas({ copy: null }))
    expect(screen.getByTestId('pdf-preview-resolving')).toHaveAttribute('role', 'status')
    preparing.unmount()

    const processing = render(canvas({ copy: 'watermarked', wm: { status: 'processing', pageCount: 0 } }))
    expect(screen.getByTestId('wm-preview-processing')).toHaveAttribute('role', 'status')
    processing.unmount()

    render(canvas({ signedUrl: null, sourceFailed: true }))
    expect(screen.getByRole('alert')).toContainElement(screen.getByTestId('preview-unavailable'))
  })
})

describe('PageCanvas, the watermarked frame', () => {
  it('forces no shape on the frame, so a page that is not Letter-shaped is whole', async () => {
    loads(fakePdf(5, fakePage(595, 842)))
    render(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }))
    await act(async () => {})
    const frame = screen.getByTestId('page-frame')
    expect(frame.style.aspectRatio).toBe('')
    expect(frame.className).not.toContain('overflow-hidden')
  })

  it('holds the real page shape for the image until it has loaded, then lets the image decide', async () => {
    loads(fakePdf(5, fakePage(600, 300)))
    render(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }))
    await act(async () => {})
    const img = screen.getByRole('img')
    expect(img.style.aspectRatio.replace(/\s/g, '')).toBe('600/300')
    fireEvent.load(img)
    expect(img.style.aspectRatio).toBe('')
  })

  it('holds a letter-shaped box until the page shape is known', () => {
    getDocument.mockReturnValue({ promise: new Promise(() => {}), destroy } as never)
    render(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }))
    expect(screen.getByRole('img').style.aspectRatio.replace(/\s/g, '')).toBe('8.5/11')
  })
})

describe('PageCanvas, measuring the room', () => {
  it('stops observing the canvas when it goes away', async () => {
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect = disconnect
      },
    )
    const { unmount } = render(canvas())
    await screen.findByTestId('pdf-page')
    expect(disconnect).not.toHaveBeenCalled()
    unmount()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })
})

describe('PageCanvas in Arabic', () => {
  beforeEach(async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
  })

  afterEach(async () => {
    await i18n.changeLanguage('en')
  })

  it('names the region and the watermarked page in Arabic, and keeps the page itself left to right', () => {
    render(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 }, page: 2, pageCount: 12 }))
    const region = screen.getByRole('region', { name: 'الصفحة 2 من 12' })
    expect(region).toHaveAttribute('dir', 'ltr')
    expect(screen.getByRole('img', { name: 'الصفحة 2 من 12، النسخة بعلامة مائية' })).toBeInTheDocument()
  })

  it('sets the words around the page right to left', async () => {
    const { unmount } = render(canvas({ copy: null }))
    expect(screen.getByTestId('pdf-preview-resolving')).toHaveAttribute('dir', 'rtl')
    expect(screen.getByTestId('pdf-preview-resolving')).toHaveTextContent('جارٍ تجهيز المعاينة…')
    unmount()

    getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
    render(canvas())
    const unavailable = await screen.findByTestId('preview-unavailable')
    expect(unavailable.parentElement).toHaveAttribute('dir', 'rtl')
    expect(unavailable).toHaveTextContent('تعذّر عرض ملف PDF هذا')
  })

  it('says a watermarked page could not be loaded in Arabic', () => {
    render(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 }, page: 2 }))
    fireEvent.error(screen.getByRole('img'))
    expect(screen.getByText('تعذّر تحميل الصفحة 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument()
  })
})

describe('PageCanvas accessibility (axe x3)', () => {
  it('original copy', async () => {
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas(), mode))
      await screen.findByTestId('pdf-page')
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('watermarked copy', async () => {
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }), mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('preparing and applying-the-watermark states', async () => {
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas({ copy: null }), mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas({ copy: 'watermarked', wm: { status: 'processing', pageCount: 0 } }), mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('the could-not-be-displayed state, with its links and without', async () => {
    for (const mode of AXE_MODES) {
      getDocument.mockReturnValue({ promise: Promise.reject(new Error('bad')), destroy } as never)
      const r = render(inMode(canvas(), mode))
      await screen.findByTestId('preview-unavailable')
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas({ signedUrl: null, sourceFailed: true }), mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })

  it('the watermarked page that could not be loaded', async () => {
    for (const mode of AXE_MODES) {
      const r = render(inMode(canvas({ copy: 'watermarked', wm: { status: 'ready', pageCount: 5 } }), mode))
      fireEvent.error(screen.getByRole('img'))
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
