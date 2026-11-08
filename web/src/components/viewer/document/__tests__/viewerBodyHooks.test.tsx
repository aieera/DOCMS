// The state behind ViewerBody (Task 14): the page count and when it is known, where a turned page
// lands, focus going back to a hidden panel's toggle, and the current find match on the PDF's text
// layer.
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useRef, useState, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

import { FAILED_PDF, LOADING_PDF, PdfContext, type PdfState } from '../pdfHooks'
import { typeCapsOf } from '../typeCaps'
import { useCurrentPdfMatch, useFocusReturn, usePageTextRenderer, useTurnScroll, useViewerPages } from '../viewerBodyHooks'
import type { FindMatch } from '../findText'
import type { FindRenderData } from '../useDocumentFind'
import { fakePdf, pdfState, pagedPdf, fakePage } from './pdfFakes'
import { renderInViewer } from './viewerTestUtils'

const API = '*/api/v1'

function serveOcr(totalPages: number | null) {
  server.use(
    http.get(`${API}/documents/d1/versions/v1/ocr`, () =>
      totalPages === null ? HttpResponse.json({}, { status: 404 }) : HttpResponse.json({ status: 'completed', total_pages: totalPages, pages: [] }),
    ),
  )
}

function Pages() {
  const { count, known } = useViewerPages()
  return <output data-testid="pages">{`${count} ${known ? 'known' : 'unknown'}`}</output>
}

const withPdf = (pdf: PdfState, children: ReactNode) => <PdfContext.Provider value={pdf}>{children}</PdfContext.Provider>

describe('useViewerPages', () => {
  it("is not known while a PDF loads, then is pdf.js's count", async () => {
    serveOcr(9)
    const loading = renderInViewer(withPdf(LOADING_PDF, <Pages />))
    // The OCR count arrives first, but a deep link must wait for the PDF's own count.
    await waitFor(() => expect(screen.getByTestId('pages')).toHaveTextContent('9 unknown'))
    loading.unmount()

    renderInViewer(withPdf(pdfState(pagedPdf([fakePage(), fakePage(), fakePage()])), <Pages />))
    expect(screen.getByTestId('pages')).toHaveTextContent('3 known')
  })

  it("takes the watermarked copy's count when the PDF has none", () => {
    serveOcr(null)
    renderInViewer(withPdf(LOADING_PDF, <Pages />), { wm: { status: 'ready', pageCount: 6 } })
    expect(screen.getByTestId('pages')).toHaveTextContent('6 known')
  })

  it("falls back to OCR's count once a PDF failed to load, else to 1", async () => {
    serveOcr(5)
    const failed = renderInViewer(withPdf(FAILED_PDF, <Pages />))
    await waitFor(() => expect(screen.getByTestId('pages')).toHaveTextContent('5 known'))
    failed.unmount()

    serveOcr(null)
    renderInViewer(withPdf(FAILED_PDF, <Pages />))
    await waitFor(() => expect(screen.getByTestId('pages')).toHaveTextContent('1 known'))
  })

  it('reads the OCR count for a type without pdf.js, known once OCR has answered', async () => {
    serveOcr(4)
    renderInViewer(<Pages />, { doc: { mime_type: 'image/tiff' } })
    expect(screen.getByTestId('pages')).toHaveTextContent('1 unknown')
    await waitFor(() => expect(screen.getByTestId('pages')).toHaveTextContent('4 known'))
  })

  it('is one known page without a version', () => {
    renderInViewer(<Pages />, { doc: { current_version_id: undefined }, caps: typeCapsOf('application/pdf', null, false) })
    expect(screen.getByTestId('pages')).toHaveTextContent('1 known')
  })

  it('uses a loaded PDF over everything else', () => {
    renderInViewer(withPdf(pdfState(fakePdf(12) as never), <Pages />), { wm: { status: 'ready', pageCount: 6 } })
    expect(screen.getByTestId('pages')).toHaveTextContent('12 known')
  })
})

function setScroll(el: HTMLElement, v: { scrollTop?: number; scrollHeight?: number }) {
  for (const [key, value] of Object.entries(v)) Object.defineProperty(el, key, { value, configurable: true, writable: true })
}

describe('useTurnScroll', () => {
  function Turn({ onReady }: { onReady(api: { turn(edge: 'start' | 'end'): void; go(p: number): void }): void }) {
    const ref = useRef<HTMLDivElement>(null)
    const [page, setPage] = useState(1)
    const { onTurn } = useTurnScroll(page, ref)
    onReady({ turn: onTurn, go: setPage })
    return <div ref={ref} data-testid="canvas" />
  }

  it('starts every new page at its top, and PageUp at the end of the page before', () => {
    let api!: { turn(edge: 'start' | 'end'): void; go(p: number): void }
    render(<Turn onReady={(a) => (api = a)} />)
    const canvas = screen.getByTestId('canvas')

    setScroll(canvas, { scrollTop: 300, scrollHeight: 1200 })
    act(() => api.go(2)) // the pager, a thumbnail, find
    expect(canvas.scrollTop).toBe(0)

    setScroll(canvas, { scrollTop: 0, scrollHeight: 1200 })
    act(() => {
      api.turn('end') // PageUp
      api.go(1)
    })
    expect(canvas.scrollTop).toBe(1200)

    // The landing is used once: the next turn is back to the top.
    act(() => api.go(2))
    expect(canvas.scrollTop).toBe(0)
  })
})

describe('useFocusReturn', () => {
  function Panel() {
    const toggleRef = useRef<HTMLButtonElement>(null)
    const [shown, setShown] = useState(true)
    const focus = useFocusReturn(shown, toggleRef)
    return (
      <>
        <button ref={toggleRef} type="button">
          Toggle
        </button>
        <button type="button" onClick={() => setShown(false)}>
          Hide
        </button>
        <button type="button">Elsewhere</button>
        {shown && (
          <div {...focus}>
            <button type="button">Inside</button>
          </div>
        )}
      </>
    )
  }

  it('moves focus to the toggle when the panel hides while holding it', () => {
    render(<Panel />)
    screen.getByRole('button', { name: 'Inside' }).focus()
    // Hidden from elsewhere (a preference, a resize) without moving focus first.
    act(() => screen.getByRole('button', { name: 'Hide' }).click())
    expect(screen.getByRole('button', { name: 'Toggle' })).toHaveFocus()
  })

  it('leaves focus alone when it had already left the panel', () => {
    render(<Panel />)
    screen.getByRole('button', { name: 'Inside' }).focus()
    screen.getByRole('button', { name: 'Hide' }).focus()
    act(() => screen.getByRole('button', { name: 'Hide' }).click())
    expect(screen.getByRole('button', { name: 'Hide' })).toHaveFocus()
  })
})

describe('useCurrentPdfMatch', () => {
  function Layer({ current, extra = false }: { current: FindMatch | null; extra?: boolean }) {
    const ref = useRef<HTMLDivElement>(null)
    useCurrentPdfMatch(ref, current)
    return (
      <div ref={ref}>
        <span>
          <mark data-find="4">two</mark> and <mark data-find="12">four</mark>
          <mark data-find="12">teen</mark>
        </span>
        {extra && <mark data-find="20">late</mark>}
      </div>
    )
  }

  it("marks every piece of the current match, scrolls to it once per visit, and follows the text layer's redraws", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const first: FindMatch = { page: 1, start: 12, end: 20 }
    const { rerender, container } = render(<Layer current={first} />)
    const current = () => Array.from(container.querySelectorAll('mark[data-current="true"]'), (m) => m.textContent)
    expect(current()).toEqual(['four', 'teen'])
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    // pdf.js draws the text layer again (a zoom): the marking comes back, without another scroll.
    rerender(<Layer current={first} extra />)
    await waitFor(() => expect(current()).toEqual(['four', 'teen']))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    // The next match: the old one is unmarked; a new visit scrolls again.
    rerender(<Layer current={{ page: 1, start: 4, end: 7 }} extra />)
    expect(current()).toEqual(['two'])
    expect(scrollIntoView).toHaveBeenCalledTimes(2)

    rerender(<Layer current={null} extra />)
    expect(current()).toEqual([])
    scrollIntoView.mockRestore()
  })
})

// A-M3: react-pdf draws the whole text layer again each time the renderer function changes. The
// renderer is made for the page on screen, and keyed on that page's ranges, so matches turning up
// on pages far away (the document is still being read) do not redraw it.
describe('usePageTextRenderer (A-M3)', () => {
  const MARK = (start: number) =>
    `<mark class="rounded-[2px] bg-chart-5/35 text-inherit data-[current=true]:ring-2 data-[current=true]:ring-chart-5" data-find="${start}">`
  const item = (page: number, itemIndex: number, str: string) => ({ pageIndex: page - 1, pageNumber: page, itemIndex, str }) as never

  const data = (
    ranges: Array<[number, Array<[number, number]>]>,
    starts: Array<[number, number[]]> = ranges.map(([p]) => [p, [0, 8]] as [number, number[]]),
    version = 'v1',
  ): FindRenderData => ({ version, ranges: new Map(ranges), starts: new Map(starts) })
  const find = (renderData: FindRenderData | null) => ({ renderData })

  const setup = (initial: { find: ReturnType<typeof find> | null; page: number }) =>
    renderHook((props: typeof initial) => usePageTextRenderer(props.find, props.page), { initialProps: initial })

  it('is undefined without a find, without matches, and on a page without a match', () => {
    expect(setup({ find: null, page: 1 }).result.current).toBeUndefined()
    expect(setup({ find: find(null), page: 1 }).result.current).toBeUndefined()
    expect(setup({ find: find(data([[3, [[0, 3]]]])), page: 1 }).result.current).toBeUndefined()
  })

  it('draws the matches of the page on screen into its items, by item', () => {
    const { result } = setup({ find: find(data([[2, [[4, 7]]]])), page: 2 })
    const render = result.current!
    expect(render(item(2, 0, 'one two'))).toBe(`one ${MARK(4)}two</mark>`)
    // "end" is the second item, which starts after "one two\n"
    expect(render(item(2, 1, 'end'))).toBe('end')
    expect(render(item(2, 0, '<b>'))).toBe('&lt;b&gt;')
  })

  it('keeps the same renderer while matches turn up on other pages', () => {
    const { result, rerender } = setup({ find: find(data([[2, [[4, 7]]]])), page: 2 })
    const first = result.current
    rerender({ find: find(data([[2, [[4, 7]]], [30, [[0, 3]]]])), page: 2 })
    expect(result.current).toBe(first)
    rerender({ find: find(data([[2, [[4, 7]]], [30, [[0, 3]]], [31, [[1, 2]]]])), page: 2 })
    expect(result.current).toBe(first)
  })

  it('makes a new renderer when the ranges on the shown page change', () => {
    const { result, rerender } = setup({ find: find(data([[2, [[4, 7]]]])), page: 2 })
    const first = result.current!
    rerender({ find: find(data([[2, [[4, 7], [20, 23]]]])), page: 2 })
    expect(result.current).not.toBe(first)
    // The new one knows the new range; the old one does not.
    expect(result.current!(item(2, 0, 'x'.repeat(30)))).toContain(MARK(20))
    expect(first(item(2, 0, 'x'.repeat(30)))).not.toContain(MARK(20))
  })

  it('follows a page turn in the same render: the page it is given is the page it draws', () => {
    const both = find(data([[1, [[0, 3]]], [2, [[4, 7]]]]))
    const { result, rerender } = setup({ find: both, page: 1 })
    expect(result.current!(item(1, 0, 'one two'))).toBe(`${MARK(0)}one</mark> two`)
    rerender({ find: both, page: 2 })
    expect(result.current!(item(2, 0, 'one two'))).toBe(`one ${MARK(4)}two</mark>`)
    rerender({ find: both, page: 3 })
    expect(result.current).toBeUndefined()
  })

  it('does not carry a renderer over to another version with the same ranges', () => {
    const { result, rerender } = setup({ find: find(data([[1, [[4, 7]]]], undefined, 'v1')), page: 1 })
    const first = result.current
    rerender({ find: find(data([[1, [[4, 7]]]], undefined, 'v2')), page: 1 })
    expect(result.current).not.toBe(first)
  })

  it('has no renderer for a page whose items are not known yet, and gets one when they are', () => {
    const { result, rerender } = setup({ find: find(data([[5, [[4, 7]]]], [])), page: 5 })
    expect(result.current).toBeUndefined()
    rerender({ find: find(data([[5, [[4, 7]]]], [[5, [0, 8]]])), page: 5 })
    expect(result.current).toBeTypeOf('function')
  })
})
