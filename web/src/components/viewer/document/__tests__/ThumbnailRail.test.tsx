import { createRef, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced, and the
// Page stand-in records the props it was given, one entry per page number.
const pages = vi.hoisted(() => ({ props: new Map<number, Record<string, any>>() }))
vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, any>) => {
      pages.props.set(p.pageNumber, p)
      return createElement('canvas', { 'data-testid': 'thumb-page', 'data-page': p.pageNumber })
    },
  }
})

import { pdfjs } from 'react-pdf'
import arCommon from '../../../../../public/locales/ar/common.json'
import arDocuments from '../../../../../public/locales/ar/documents.json'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import { PdfSourceProvider } from '../PdfSource'
import { ThumbnailRail, type ThumbSource } from '../ThumbnailRail'
import { cleanablePdf, fakePage, fakePdf } from './pdfFakes'

const getDocument = vi.mocked(pdfjs.getDocument)
const destroy = vi.fn()

const WM: ThumbSource = { kind: 'watermarked', documentId: 'd1', versionId: 'v1' }
const ORIGINAL: ThumbSource = { kind: 'original' }

/** An IntersectionObserver whose visible pages the test chooses (`data-page` on each target). */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []
  static visible = new Set<number>([1, 2, 3])
  private targets = new Set<HTMLElement>()
  constructor(private callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this)
  }
  observe(el: Element) {
    this.targets.add(el as HTMLElement)
    this.callback([this.entry(el as HTMLElement)], this as unknown as IntersectionObserver)
  }
  unobserve(el: Element) {
    this.targets.delete(el as HTMLElement)
  }
  disconnect() {
    this.targets.clear()
    FakeIntersectionObserver.instances = FakeIntersectionObserver.instances.filter((i) => i !== this)
  }
  takeRecords() {
    return []
  }
  private entry(el: HTMLElement) {
    return {
      target: el,
      isIntersecting: FakeIntersectionObserver.visible.has(Number(el.dataset.page)),
    } as unknown as IntersectionObserverEntry
  }
  /** Scroll: report these pages as the visible ones. */
  static scrollTo(visible: number[]) {
    FakeIntersectionObserver.visible = new Set(visible)
    act(() => {
      for (const io of FakeIntersectionObserver.instances) {
        io.callback([...io.targets].map((el) => io.entry(el)), io as unknown as IntersectionObserver)
      }
    })
  }
}

function rail(over: Partial<Parameters<typeof ThumbnailRail>[0]> = {}): ReactElement {
  return <ThumbnailRail source={WM} pageCount={30} page={2} onPick={vi.fn()} {...over} />
}

const last = <T,>(items: T[]): T | undefined => items[items.length - 1]
const imgs = (container: HTMLElement) => [...container.querySelectorAll('img')]
const pageOf = (img: Element) => Number(img.closest('[data-page]')?.getAttribute('data-page'))
const pagesOf = (container: HTMLElement) => imgs(container).map(pageOf).sort((a, b) => a - b)
/** Every image that is still loading finishes. */
const finishAll = (container: HTMLElement) => {
  act(() => {
    for (const img of imgs(container)) fireEvent.load(img)
  })
}

beforeEach(() => {
  FakeIntersectionObserver.instances = []
  FakeIntersectionObserver.visible = new Set([1, 2, 3])
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  pages.props.clear()
  getDocument.mockReset()
  destroy.mockReset()
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  await i18n.changeLanguage('en')
})

describe('ThumbnailRail structure and keys', () => {
  it('is a navigation of page buttons with the current one marked', () => {
    render(rail())
    expect(screen.getByRole('navigation', { name: 'Pages' })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(30)
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Page 3' })).not.toHaveAttribute('aria-current')
  })

  it('has one tab stop, on the current page', () => {
    render(rail())
    const stops = screen.getAllByRole('button').filter((b) => b.tabIndex === 0)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toBe(screen.getByRole('button', { name: 'Page 2' }))
  })

  it('moves focus with the arrow keys and carries the tab stop along', async () => {
    const user = userEvent.setup()
    render(rail())

    screen.getByRole('button', { name: 'Page 2' }).focus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Page 3' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Page 3' }).tabIndex).toBe(0)
    expect(screen.getByRole('button', { name: 'Page 2' }).tabIndex).toBe(-1)

    await user.keyboard('{ArrowUp}{ArrowUp}')
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveFocus()
    // Held at the first page.
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveFocus()
    expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1)
  })

  it('jumps to the ends with Home and End and picks with Enter', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(rail({ onPick }))

    screen.getByRole('button', { name: 'Page 2' }).focus()
    await user.keyboard('{End}')
    expect(screen.getByRole('button', { name: 'Page 30' })).toHaveFocus()
    // Held at the last page.
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Page 30' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onPick).toHaveBeenCalledWith(30)

    await user.keyboard('{Home}')
    expect(screen.getByRole('button', { name: 'Page 1' })).toHaveFocus()
  })

  it('moving focus does not pick a page; clicking does', async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(rail({ onPick }))
    screen.getByRole('button', { name: 'Page 2' }).focus()
    await user.keyboard('{ArrowDown}')
    expect(onPick).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Page 9' }))
    expect(onPick).toHaveBeenCalledWith(9)
  })

  it('returns the tab stop to the current page when the page changes', async () => {
    const user = userEvent.setup()
    const { rerender } = render(rail({ page: 2 }))
    screen.getByRole('button', { name: 'Page 2' }).focus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('button', { name: 'Page 4' }).tabIndex).toBe(0)

    rerender(rail({ page: 10 }))
    expect(screen.getByRole('button', { name: 'Page 10' }).tabIndex).toBe(0)
    expect(screen.getByRole('button', { name: 'Page 4' }).tabIndex).toBe(-1)
  })

  it('keeps a tab stop when the page count shrinks below the page focus had moved to', async () => {
    const user = userEvent.setup()
    const { rerender } = render(rail({ page: 2, pageCount: 30 }))
    screen.getByRole('button', { name: 'Page 2' }).focus()
    await user.keyboard('{End}')
    expect(screen.getByRole('button', { name: 'Page 30' }).tabIndex).toBe(0)

    // A new version with 10 pages: the stop goes to the last page that exists.
    rerender(rail({ page: 2, pageCount: 10 }))
    const stops = screen.getAllByRole('button').filter((b) => b.tabIndex === 0)
    expect(stops).toEqual([screen.getByRole('button', { name: 'Page 10' })])
  })

  it('treats a page past the end as the last page', () => {
    render(rail({ pageCount: 5, page: 99 }))
    expect(screen.getByRole('button', { name: 'Page 5' })).toHaveAttribute('aria-current', 'page')
  })

  it('hands its nav element to the caller (the keyboard hook looks for focus inside it)', () => {
    const ref = createRef<HTMLElement>()
    render(<ThumbnailRail ref={ref} source={WM} pageCount={5} page={1} onPick={vi.fn()} />)
    expect(ref.current).toBe(screen.getByRole('navigation', { name: 'Pages' }))
  })

  it('scrolls the current page into view, and again when the page changes', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const { rerender } = render(rail({ page: 2 }))
    expect(last(scroll.mock.contexts)).toBe(screen.getByRole('button', { name: 'Page 2' }))

    rerender(rail({ page: 9 }))
    expect(last(scroll.mock.contexts)).toBe(screen.getByRole('button', { name: 'Page 9' }))
    expect(last(scroll.mock.calls)).toEqual([{ block: 'nearest', inline: 'nearest' }])
  })
})

describe('ThumbnailRail look', () => {
  it('rings the current page 2px in the foreground colour and the others 1px in the border colour', () => {
    render(rail())
    const frame = (n: number) => within(screen.getByRole('button', { name: `Page ${n}` })).getByTestId('thumb-frame')
    expect(frame(2)).toHaveClass('ring-2', 'ring-foreground')
    expect(frame(3)).toHaveClass('ring-1', 'ring-border')
    expect(frame(2)).toHaveAttribute('dir', 'ltr')
    expect(frame(2)).toHaveStyle({ width: '72px' })
  })

  it('is 93px tall for a Letter page, before or without the PDF', () => {
    render(rail())
    expect(within(screen.getByRole('button', { name: 'Page 9' })).getByTestId('thumb-frame')).toHaveStyle({ height: '93px' })
  })

  it('takes the height from the page shape: its own once drawn, the first page\'s before', async () => {
    const pdf = {
      numPages: 30,
      getPage: vi.fn(async (n: number) => (n === 2 ? fakePage(792, 612) : fakePage(612, 792))),
    }
    getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy } as never)
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        {rail()}
      </PdfSourceProvider>,
    )
    const height = (n: number) => within(screen.getByRole('button', { name: `Page ${n}` })).getByTestId('thumb-frame')
    // Page 2 is landscape and drawn: 72 x 612 / 792 = 55.6. The undrawn pages keep page 1's shape.
    await vi.waitFor(() => expect(height(2)).toHaveStyle({ height: '56px' }))
    expect(height(1)).toHaveStyle({ height: '93px' })
    expect(height(9)).toHaveStyle({ height: '93px' })
  })

  it('shapes the undrawn pages like the first page', async () => {
    getDocument.mockReturnValue({ promise: Promise.resolve(fakePdf(30, fakePage(792, 612))), destroy } as never)
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        {rail()}
      </PdfSourceProvider>,
    )
    await vi.waitFor(() => {
      expect(within(screen.getByRole('button', { name: 'Page 9' })).getByTestId('thumb-frame')).toHaveStyle({ height: '56px' })
    })
  })

  it('names the pages in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    i18n.addResourceBundle('ar', 'documents', arDocuments, true, true)
    await i18n.changeLanguage('ar')
    render(rail({ pageCount: 5 }))
    expect(screen.getByRole('navigation', { name: 'الصفحات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'الصفحة 2' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('ThumbnailRail lazy rendering (watermarked copy)', () => {
  it('draws images only for the visible pages and four either side, two at a time', () => {
    // Pages 1-3 are visible: pages 1-7 may draw. Before the browser has reported what is visible
    // the current page (2) and the one after it go first; only two are fetched until one finishes.
    const { container } = render(rail())
    expect(pagesOf(container)).toEqual([2, 3])

    const seen = new Set<number>()
    for (let step = 0; step < 20; step += 1) {
      for (const img of imgs(container)) seen.add(pageOf(img))
      const loading = imgs(container).filter((img) => !img.hasAttribute('data-done'))
      expect(loading.length).toBeLessThanOrEqual(2)
      if (loading.length === 0) break
      act(() => {
        fireEvent.load(loading[0])
        loading[0].setAttribute('data-done', '')
      })
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(container.querySelectorAll('img').length).toBeLessThanOrEqual(7)
    expect(pagesOf(container)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('fetches each image from its page endpoint, lazily and without text alternative noise', () => {
    const { container } = render(rail())
    const first = imgs(container)[0]
    expect(first.getAttribute('src')).toMatch(/\/documents\/d1\/versions\/v1\/wm\/pages\/2$/)
    expect(first).toHaveAttribute('loading', 'lazy')
    expect(first).toHaveAttribute('decoding', 'async')
    expect(first).toHaveAttribute('alt', '')
  })

  it('goes on to the next thumbnail when one fails to load', () => {
    const { container } = render(rail())
    expect(pagesOf(container)).toEqual([2, 3])
    act(() => {
      fireEvent.error(imgs(container)[0])
    })
    // The failed one is left as an empty frame, and the next starts.
    expect(pagesOf(container)).toEqual([1, 3])
  })

  it('follows the scroll: new pages draw, those more than 20 away are released', () => {
    const { container } = render(rail({ pageCount: 60 }))
    for (let i = 0; i < 10; i += 1) finishAll(container)
    expect(pagesOf(container)).toEqual([1, 2, 3, 4, 5, 6, 7])

    // Visible 22-24: page 2 is exactly 20 away and is kept, page 1 is 21 away and is released.
    FakeIntersectionObserver.scrollTo([22, 23, 24])
    for (let i = 0; i < 12; i += 1) finishAll(container)
    expect(pagesOf(container)).toEqual([2, 3, 4, 5, 6, 7, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28])
    expect(screen.getByRole('button', { name: 'Page 1' }).querySelector('img')).toBeNull()

    // Far away: everything behind is released, the new neighbourhood is drawn.
    FakeIntersectionObserver.scrollTo([50, 51])
    for (let i = 0; i < 12; i += 1) finishAll(container)
    expect(pagesOf(container)).toEqual([46, 47, 48, 49, 50, 51, 52, 53, 54, 55])
  })

  it('draws around the current page when it cannot observe the scroll', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const { container } = render(rail({ pageCount: 60, page: 30 }))
    for (let i = 0; i < 10; i += 1) finishAll(container)
    expect(pagesOf(container)).toEqual([26, 27, 28, 29, 30, 31, 32, 33, 34])
  })

  it('starts afresh for another version of the document', () => {
    const { container, rerender } = render(rail())
    finishAll(container)
    const before = imgs(container).map((i) => i.getAttribute('src'))
    expect(before.every((s) => s?.includes('/versions/v1/'))).toBe(true)

    rerender(rail({ source: { kind: 'watermarked', documentId: 'd1', versionId: 'v2' } }))
    expect(imgs(container).every((i) => i.getAttribute('src')?.includes('/versions/v2/'))).toBe(true)
    expect(imgs(container)).toHaveLength(2)
  })

  it('draws a page again for another source, though it failed on the first', () => {
    const { container, rerender } = render(rail())
    // Page 2 is admitted on both sources; it fails on v1.
    const v1 = imgs(container).find((img) => pageOf(img) === 2)!
    act(() => {
      fireEvent.error(v1)
    })
    expect(imgs(container).find((img) => pageOf(img) === 2)).toBeUndefined()

    rerender(rail({ source: { kind: 'watermarked', documentId: 'd1', versionId: 'v2' } }))
    const v2 = imgs(container).find((img) => pageOf(img) === 2)
    expect(v2?.getAttribute('src')).toMatch(/\/versions\/v2\/wm\/pages\/2$/)
  })

  it('does not let a stuck image hold a slot for ever', () => {
    vi.useFakeTimers()
    const { container } = render(rail())
    expect(pagesOf(container)).toEqual([2, 3])
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    // Neither image reported back; both slots were given up and the next two were started.
    expect(pagesOf(container)).toEqual(expect.arrayContaining([1, 2, 3, 4]))
  })
})

describe('ThumbnailRail lazy rendering (original copy)', () => {
  function original(pageCount = 30) {
    getDocument.mockReturnValue({ promise: Promise.resolve(fakePdf(pageCount)), destroy } as never)
    return (
      <PdfSourceProvider url="https://s/1" versionId="v1">
        {rail({ source: ORIGINAL, pageCount })}
      </PdfSourceProvider>
    )
  }

  it('draws nothing until the PDF has loaded', () => {
    let resolve!: (pdf: unknown) => void
    getDocument.mockReturnValue({ promise: new Promise((r) => (resolve = r)), destroy } as never)
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        {rail({ source: ORIGINAL })}
      </PdfSourceProvider>,
    )
    expect(screen.queryAllByTestId('thumb-page')).toHaveLength(0)
    expect(screen.getAllByRole('button')).toHaveLength(30)
    act(() => resolve(fakePdf(30)))
  })

  it('draws a 72px page at 1.5x without text or annotation layers', async () => {
    render(original())
    await vi.waitFor(() => expect(screen.queryAllByTestId('thumb-page').length).toBeGreaterThan(0))

    const first = pages.props.get(1)!
    expect(first.pageNumber).toBe(1)
    expect(first.width).toBe(72)
    expect(first.devicePixelRatio).toBe(1.5)
    expect(first.renderTextLayer).toBe(false)
    expect(first.renderAnnotationLayer).toBe(false)
    expect(first.pdf).toBeTruthy()
  })

  it('draws two at a time, and the next when one has rendered or failed', async () => {
    render(original())
    const drawn = () => screen.queryAllByTestId('thumb-page').map((p) => Number(p.getAttribute('data-page')))
    // Pages 1-3 are visible; the PDF loaded after they were reported, so they go first.
    await vi.waitFor(() => expect(drawn()).toEqual([1, 2]))

    act(() => pages.props.get(1)!.onRenderSuccess())
    expect(drawn()).toEqual([1, 2, 3])
    // A failed page is left as an empty frame, and its place goes to the next.
    act(() => pages.props.get(2)!.onRenderError(new Error('x')))
    expect(drawn()).toEqual([1, 3, 4])
    act(() => pages.props.get(3)!.onLoadError(new Error('x')))
    expect(drawn()).toEqual([1, 4, 5])
  })

  it('draws a page again on a refreshed document, though it failed on the old one', async () => {
    getDocument.mockReturnValueOnce({ promise: Promise.resolve(fakePdf(30)), destroy } as never)
    const view = (url: string) => (
      <PdfSourceProvider url={url} versionId="v1">
        {rail({ source: ORIGINAL })}
      </PdfSourceProvider>
    )
    const { rerender } = render(view('https://s/1'))
    const drawn = () => screen.queryAllByTestId('thumb-page').map((p) => Number(p.getAttribute('data-page')))
    await vi.waitFor(() => expect(drawn()).toEqual([1, 2]))
    act(() => pages.props.get(1)!.onLoadError(new Error('destroyed')))
    expect(drawn()).not.toContain(1)

    getDocument.mockReturnValueOnce({ promise: Promise.resolve(fakePdf(30)), destroy } as never)
    rerender(view('https://s/2'))
    await vi.waitFor(() => expect(drawn()).toEqual([1, 2]))
  })

  // A thumbnail that leaves the window gives its canvas back, and pdf.js the page's decoded data:
  // scrolling the rail of a 500-page scan must not keep a bitmap per page visited (A-I3).
  it('releases the decoded data of a page whose thumbnail leaves the window', async () => {
    const { pdf, pages: proxies } = cleanablePdf(60)
    getDocument.mockReturnValue({ promise: Promise.resolve(pdf), destroy } as never)
    render(
      <PdfSourceProvider url="https://s/1" versionId="v1">
        {rail({ source: ORIGINAL, pageCount: 60 })}
      </PdfSourceProvider>,
    )
    const drawn = () => screen.queryAllByTestId('thumb-page').map((p) => Number(p.getAttribute('data-page')))
    await vi.waitFor(() => expect(drawn()).toEqual([1, 2]))
    act(() => pages.props.get(1)!.onRenderSuccess())
    act(() => pages.props.get(2)!.onRenderSuccess())
    expect(proxies[0].cleanup).not.toHaveBeenCalled()

    // Far away: pages 1 and 2 are more than 20 away and are released.
    FakeIntersectionObserver.scrollTo([50, 51])
    await vi.waitFor(() => expect(proxies[0].cleanup).toHaveBeenCalledTimes(1))
    expect(proxies[1].cleanup).toHaveBeenCalledTimes(1)
    expect(proxies[49].cleanup).not.toHaveBeenCalled()
  })

  it('starts afresh when the document is swapped for a refreshed one', async () => {
    const first = fakePdf(30)
    getDocument.mockReturnValueOnce({ promise: Promise.resolve(first), destroy } as never)
    const view = (url: string) => (
      <PdfSourceProvider url={url} versionId="v1">
        {rail({ source: ORIGINAL })}
      </PdfSourceProvider>
    )
    const { rerender } = render(view('https://s/1'))
    await vi.waitFor(() => expect(screen.queryAllByTestId('thumb-page')).toHaveLength(2))
    act(() => pages.props.get(1)!.onRenderSuccess())
    expect(screen.getAllByTestId('thumb-page')).toHaveLength(3)

    const second = fakePdf(30)
    getDocument.mockReturnValueOnce({ promise: Promise.resolve(second), destroy } as never)
    rerender(view('https://s/2'))
    await vi.waitFor(() => expect(pages.props.get(1)!.pdf).toBe(second))
    // Back to two in flight on the new document, not the three the old one had reached.
    expect(screen.getAllByTestId('thumb-page')).toHaveLength(2)
  })
})

describe('ThumbnailRail accessibility', () => {
  it('has no axe violations in light, dark and RTL', async () => {
    for (const mode of AXE_MODES) {
      const r = render(inMode(rail({ pageCount: 12 }), mode))
      await expectNoAxeViolations(r.container)
      r.unmount()
    }
  })
})
