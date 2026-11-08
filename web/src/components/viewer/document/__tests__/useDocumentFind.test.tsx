import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

// Counts how many texts are set to be folded, whoever sets them.
vi.mock('../findText', async (importOriginal) => {
  const real = await importOriginal<typeof import('../findText')>()
  return { ...real, startFold: vi.fn(real.startFold) }
})

import { FOLD_CHARS, startFold } from '../findText'
import { PdfContext, type PdfState } from '../pdfHooks'
import { useDocumentFind, type FindSource } from '../useDocumentFind'
import { deferred } from './pdfFakes'

// A pdf.js document whose pages hold one line each, `page <n> ...`; `reads` records every page whose
// text was asked for.
function textPdf(numPages: number, textOf: (n: number) => string = (n) => `page ${n}`) {
  const reads: number[] = []
  return {
    numPages,
    reads,
    getPage: vi.fn(async (n: number) => ({
      getTextContent: async () => {
        reads.push(n)
        return { items: [{ str: textOf(n), hasEOL: true }, { str: 'end', hasEOL: false }] }
      },
    })),
  }
}

type FakePdf = ReturnType<typeof textPdf>

function ready(pdf: FakePdf, versionId = 'v1'): PdfState {
  return { pdf: pdf as never, numPages: pdf.numPages, status: 'ready', versionId }
}

let client: QueryClient
function wrapperFor(pdf: PdfState | { current: PdfState }) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <PdfContext.Provider value={'current' in pdf ? pdf.current : pdf}>{children}</PdfContext.Provider>
      </QueryClientProvider>
    )
  }
}

const pdfSource = (versionId = 'v1'): FindSource => ({ kind: 'pdf', versionId })

// Idle callbacks the test runs by hand, one tick at a time.
let idle: Array<{ id: number; cb: () => void }>
let nextId: number
function stubIdle() {
  idle = []
  nextId = 1
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
    const id = nextId++
    idle.push({ id, cb })
    return id
  })
  vi.stubGlobal('cancelIdleCallback', (id: number) => {
    idle = idle.filter((i) => i.id !== id)
  })
}
async function tick() {
  const next = idle.shift()
  if (!next) throw new Error('no idle callback is waiting')
  await act(async () => {
    next.cb()
  })
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
})
afterEach(() => {
  // Unmounting cancels the idle callbacks, so it has to happen while the stubs are still there.
  cleanup()
  vi.unstubAllGlobals()
})

describe('useDocumentFind, the PDF text', () => {
  it('reads every page once, says it is indexing until it has, and caches the page texts per version', async () => {
    const pdf = textPdf(25)
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(ready(pdf)) })
    expect(result.current.indexing).toBe(true)
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(pdf.reads).toHaveLength(25)
    expect(new Set(pdf.reads).size).toBe(25)
    expect(client.getQueryData(['pdf-text', 'v1'])).toHaveLength(25)
    expect(result.current.matches).toHaveLength(25)
  })

  it('reads at most 10 pages in an idle tick, and the next tick when the thread is idle again', async () => {
    stubIdle()
    const pdf = textPdf(25)
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(ready(pdf)) })
    expect(pdf.reads).toHaveLength(0)
    await tick()
    expect(pdf.reads).toHaveLength(10)
    expect(result.current.indexing).toBe(true)
    expect(result.current.matches).toHaveLength(10)
    await tick()
    expect(pdf.reads).toHaveLength(20)
    await tick()
    expect(pdf.reads).toHaveLength(25)
    expect(result.current.indexing).toBe(false)
    expect(idle).toHaveLength(0)
  })

  it('falls back to a timer where the browser has no idle callbacks', async () => {
    vi.stubGlobal('requestIdleCallback', undefined)
    const pdf = textPdf(3)
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(ready(pdf)) })
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(pdf.reads).toHaveLength(3)
  })

  it('stops reading when the version changes, and starts on the new one', async () => {
    stubIdle()
    const a = textPdf(25)
    const b = textPdf(5, (n) => `other ${n}`)
    const pdf = { current: ready(a) }
    const { result, rerender } = renderHook(({ source }) => useDocumentFind(source, 'page'), {
      wrapper: wrapperFor(pdf),
      initialProps: { source: pdfSource('v1') },
    })
    await tick()
    expect(a.reads).toHaveLength(10)

    pdf.current = ready(b, 'v2')
    rerender({ source: pdfSource('v2') })
    expect(idle).toHaveLength(1) // the v1 tick was cancelled; v2 queued its own
    expect(result.current.matches).toEqual([])
    expect(result.current.indexing).toBe(true)
    await tick() // v2 has 5 pages: one tick reads them all
    expect(a.reads).toHaveLength(10)
    expect(b.reads).toHaveLength(5)
    expect(result.current.indexing).toBe(false)
    expect(client.getQueryData(['pdf-text', 'v1'])).toBeUndefined()
    expect(client.getQueryData(['pdf-text', 'v2'])).toHaveLength(5)
  })

  it('reads nothing until the provider holds the version it was asked about', async () => {
    const pdf = textPdf(3)
    const { result } = renderHook(() => useDocumentFind(pdfSource('v2'), 'page'), { wrapper: wrapperFor(ready(pdf, 'v1')) })
    await new Promise((r) => setTimeout(r, 20))
    expect(pdf.reads).toHaveLength(0)
    expect(result.current.indexing).toBe(true)
  })

  it('stops saying it is indexing when the document could not be loaded', () => {
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'page'), {
      wrapper: wrapperFor({ pdf: null, numPages: 0, status: 'error', versionId: null }),
    })
    expect(result.current.indexing).toBe(false)
    expect(result.current.matches).toEqual([])
  })

  it('serves the cached page texts without reading the document again', async () => {
    client.setQueryData(['pdf-text', 'v1'], [
      { text: 'alpha\nbeta', itemStarts: [0, 6] },
      { text: 'gamma', itemStarts: [0] },
    ])
    const pdf = textPdf(2)
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'gamma'), { wrapper: wrapperFor(ready(pdf)) })
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(pdf.reads).toHaveLength(0)
    expect(result.current.matches).toEqual([{ page: 2, start: 0, end: 5 }])
    // the cached item starts are what the text layer is drawn from
    expect(result.current.renderData?.starts.get(2)).toEqual([0])
  })

  it('keeps what it has read when a refreshed signed URL swaps the document, and reads the rest from the new one', async () => {
    stubIdle()
    const a = textPdf(25)
    const b = textPdf(25)
    const pdf = { current: ready(a) }
    const { result, rerender } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(pdf) })
    await tick()
    expect(a.reads).toHaveLength(10)

    pdf.current = ready(b)
    rerender()
    expect(result.current.matches).toHaveLength(10)
    await tick()
    await tick()
    expect(result.current.indexing).toBe(false)
    expect(b.reads.sort((x, y) => x - y)).toEqual(Array.from({ length: 15 }, (_, i) => i + 11))
    expect(result.current.matches).toHaveLength(25)
  })

  it('tolerates a call that fails because the document was destroyed under it', async () => {
    stubIdle()
    const gate = deferred<void>()
    const dying = {
      numPages: 12,
      getPage: vi.fn(async () => {
        await gate.promise
        throw new Error('Transport destroyed')
      }),
    }
    const live = textPdf(12)
    const pdf = { current: ready(dying as never) }
    const { result, rerender } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(pdf) })
    await tick() // its calls wait on the gate
    pdf.current = ready(live)
    rerender() // the swap: the dying document's run is cancelled while its calls are in flight
    await act(async () => {
      gate.resolve()
    })
    expect(result.current.indexing).toBe(true)
    await tick()
    await tick()
    expect(result.current.indexing).toBe(false)
    expect(live.reads.sort((x, y) => x - y)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
    expect(result.current.matches).toHaveLength(12)
  })

  it('does not cache a document with a page it could not read, and goes on without that page', async () => {
    const pdf = textPdf(3)
    const read = pdf.getPage.getMockImplementation()!
    pdf.getPage.mockImplementation(async (n: number) => {
      if (n === 2) throw new Error('bad page')
      return read(n)
    })
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'page'), { wrapper: wrapperFor(ready(pdf)) })
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(result.current.matches.map((m) => m.page)).toEqual([1, 3])
    expect(client.getQueryData(['pdf-text', 'v1'])).toBeUndefined()
  })
})

// What the text layer is drawn from (A-M3): the ranges of the pages with matches, where the items of
// those pages start, and the version they belong to. The renderer itself is made for the page being
// shown (`usePageTextRenderer`, viewerBodyHooks).
describe('useDocumentFind, what the text layer needs', () => {
  const pages = (n: number) => (p: number) => (p === 1 ? 'one two' : p <= n ? `filler ${p}` : '')

  it('gives the ranges of each page with a match and where that page\'s items start', async () => {
    const pdf = textPdf(2, pages(2))
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'TWO'), { wrapper: wrapperFor(ready(pdf)) })
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(result.current.matches).toEqual([{ page: 1, start: 4, end: 7 }])
    const data = result.current.renderData!
    expect(data.version).toBe('v1')
    expect([...data.ranges]).toEqual([[1, [[4, 7]]]])
    // the second item of page 1 ("end") starts after "one two\n"
    expect([...data.starts]).toEqual([[1, [0, 8]]])
  })

  it('has no render data without matches', async () => {
    const pdf = textPdf(2, pages(2))
    const { result, rerender } = renderHook(({ q }) => useDocumentFind(pdfSource(), q), {
      wrapper: wrapperFor(ready(pdf)),
      initialProps: { q: '' },
    })
    await waitFor(() => expect(result.current.indexing).toBe(false))
    expect(result.current.renderData).toBeNull()
    rerender({ q: 'zzz' })
    expect(result.current.matches).toEqual([])
    expect(result.current.renderData).toBeNull()
    rerender({ q: 'two' })
    expect(result.current.renderData).not.toBeNull()
  })

  it('hands over the same result while pages without a match are being read, and a new one for a page with a match', async () => {
    stubIdle()
    const pdf = textPdf(25, (n) => (n === 1 || n === 22 ? 'one two' : `filler ${n}`))
    const { result } = renderHook(() => useDocumentFind(pdfSource(), 'two'), { wrapper: wrapperFor(ready(pdf)) })
    await tick()
    const first = result.current
    expect(first.matches).toHaveLength(1)
    await tick() // pages 11-20: nothing new, and the same result: the viewer is not told
    expect(result.current).toBe(first)
    await tick() // pages 21-25: page 22 matches
    expect(result.current).not.toBe(first)
    expect(result.current.matches).toHaveLength(2)
    expect([...result.current.renderData!.ranges.keys()]).toEqual([1, 22])
    expect(result.current.renderData!.starts.get(22)).toEqual([0, 8])
  })

  it('has no render data for a source that is not a PDF', () => {
    const source: FindSource = { kind: 'text', pages: ['one two'] }
    const { result } = renderHook(() => useDocumentFind(source, 'two'), { wrapper: wrapperFor(ready(textPdf(1))) })
    expect(result.current.matches).toHaveLength(1)
    expect(result.current.renderData).toBeNull()
  })
})

describe('useDocumentFind, the other sources', () => {
  it('finds nothing without a source', () => {
    const { result } = renderHook(() => useDocumentFind(null, 'x'), { wrapper: wrapperFor(ready(textPdf(1))) })
    expect(result.current).toMatchObject({ matches: [], capped: false, indexing: false, renderData: null })
  })

  it.each<FindSource>([
    { kind: 'ocr', pages: ['x', 'one two'], navOnly: true },
    { kind: 'ocr-raw', pages: ['x', 'one two'] },
    { kind: 'text', pages: ['x', 'one two'] },
  ])('searches the text of a $kind source, with no text layer to draw into', (source) => {
    const { result } = renderHook(() => useDocumentFind(source, 'Two'), { wrapper: wrapperFor(ready(textPdf(1))) })
    expect(result.current.matches).toEqual([{ page: 2, start: 4, end: 7 }])
    expect(result.current.indexing).toBe(false)
    expect(result.current.renderData).toBeNull()
  })

  it('reads no PDF for a text source', () => {
    const pdf = textPdf(3)
    renderHook(() => useDocumentFind({ kind: 'text', pages: ['a'] }, 'a'), { wrapper: wrapperFor(ready(pdf)) })
    expect(pdf.getPage).not.toHaveBeenCalled()
  })

  it('reports that it stopped at 1000', () => {
    const source: FindSource = { kind: 'text', pages: ['a'.repeat(1500)] }
    const { result } = renderHook(() => useDocumentFind(source, 'a'), { wrapper: wrapperFor(ready(textPdf(1))) })
    expect(result.current.capped).toBe(true)
    expect(result.current.matches).toHaveLength(1000)
  })

  it('folds the pages of a text source only once there is a query, and keeps them folded after it is cleared', () => {
    const source: FindSource = { kind: 'text', pages: ['one two', 'two'] }
    vi.mocked(startFold).mockClear()
    const { result, rerender } = renderHook(({ q }) => useDocumentFind(source, q), {
      wrapper: wrapperFor(ready(textPdf(1))),
      initialProps: { q: '' },
    })
    expect(startFold).not.toHaveBeenCalled()
    expect(result.current.matches).toEqual([])
    rerender({ q: '   ' })
    expect(startFold).not.toHaveBeenCalled()

    rerender({ q: 'two' })
    expect(startFold).toHaveBeenCalledTimes(1)
    expect(result.current.matches).toHaveLength(2)

    rerender({ q: '' })
    rerender({ q: 'one' })
    expect(startFold).toHaveBeenCalledTimes(1)
    expect(result.current.matches).toHaveLength(1)
  })

  it('gives the same result back while nothing it depends on changes', () => {
    const source: FindSource = { kind: 'text', pages: ['one two'] }
    const { result, rerender } = renderHook(() => useDocumentFind(source, 'two'), { wrapper: wrapperFor(ready(textPdf(1))) })
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })
})

// A-M2: a stored file can be 2 MiB. Folding it whole froze the tab for 0.4 to 1 s on the first query.
describe('useDocumentFind, a long text (A-M2)', () => {
  const needleAt = (n: number, filler: string) => filler.repeat(n) + ' needle ' + filler.repeat(3)

  it('folds the start at once and the rest in idle ticks of a bounded size, saying it is indexing meanwhile', async () => {
    stubIdle()
    vi.mocked(startFold).mockClear()
    const filler = 'lorem ipsum dolor sit amet '
    const text = needleAt(Math.ceil((FOLD_CHARS * 3.5) / filler.length), filler)
    const source: FindSource = { kind: 'text', pages: [text] }
    const { result } = renderHook(() => useDocumentFind(source, 'needle'), { wrapper: wrapperFor(ready(textPdf(1))) })

    // The first slice is in; the needle lies beyond it.
    expect(result.current.matches).toEqual([])
    expect(result.current.indexing).toBe(true)
    expect(idle.length).toBe(1)

    let ticks = 0
    while (idle.length > 0) {
      await tick()
      ticks++
      if (ticks > 50) throw new Error('never finishes')
    }
    // 3.5 slices' worth beyond the first one needs several ticks, not one.
    expect(ticks).toBeGreaterThanOrEqual(3)
    expect(result.current.indexing).toBe(false)
    expect(result.current.matches).toHaveLength(1)
    const at = text.indexOf('needle')
    expect(result.current.matches[0]).toEqual({ page: 1, start: at, end: at + 6 })
    expect(startFold).toHaveBeenCalledTimes(1)
  })

  it('finds what lies in the part folded so far while the rest is still being folded', async () => {
    stubIdle()
    const source: FindSource = { kind: 'text', pages: ['needle ' + 'x'.repeat(FOLD_CHARS * 3)] }
    const { result } = renderHook(() => useDocumentFind(source, 'needle'), { wrapper: wrapperFor(ready(textPdf(1))) })
    expect(result.current.matches).toEqual([{ page: 1, start: 0, end: 6 }])
    expect(result.current.indexing).toBe(true)
  })

  it('no tick of a 2 MiB Arabic file holds the thread for 100 ms', async () => {
    stubIdle()
    const text = 'الخدمات الرئيسية للعقد وفقاً لِلشُّروط المُتَّفَق عَلَيْها. '.repeat(Math.ceil((2 * 1024 * 1024) / 60)).slice(0, 2 * 1024 * 1024)
    const source: FindSource = { kind: 'text', pages: [text] }
    const started = performance.now()
    const { result } = renderHook(() => useDocumentFind(source, 'للشروط'), { wrapper: wrapperFor(ready(textPdf(1))) })
    let longest = performance.now() - started // the first slice, folded while rendering
    let ticks = 0
    while (idle.length > 0) {
      const t0 = performance.now()
      await tick()
      longest = Math.max(longest, performance.now() - t0)
      ticks++
    }
    expect(result.current.indexing).toBe(false)
    expect(result.current.matches).toHaveLength(1000)
    expect(result.current.capped).toBe(true)
    expect(ticks).toBeGreaterThan(50)
    expect(longest).toBeLessThan(100)
  }, 60_000)

  it('starts over for another text, and cancels the old one', async () => {
    stubIdle()
    const one: FindSource = { kind: 'text', pages: ['a '.repeat(FOLD_CHARS * 2)] }
    const two: FindSource = { kind: 'text', pages: ['b needle ' + 'b '.repeat(FOLD_CHARS)] }
    const { result, rerender } = renderHook(({ source }) => useDocumentFind(source, 'needle'), {
      wrapper: wrapperFor(ready(textPdf(1))),
      initialProps: { source: one },
    })
    expect(result.current.matches).toEqual([])
    rerender({ source: two })
    expect(result.current.matches).toHaveLength(1)
    expect(idle).toHaveLength(1) // the old text's tick was cancelled
    while (idle.length > 0) await tick()
    expect(result.current.indexing).toBe(false)
    expect(result.current.matches).toHaveLength(1)
  })

  it('does not hand the viewer a new result when a tick finds nothing new', async () => {
    stubIdle()
    const source: FindSource = { kind: 'text', pages: ['needle ' + 'x'.repeat(FOLD_CHARS * 4)] }
    const { result } = renderHook(() => useDocumentFind(source, 'needle'), { wrapper: wrapperFor(ready(textPdf(1))) })
    const first = result.current
    await tick()
    await tick()
    expect(result.current).toBe(first)
    while (idle.length > 0) await tick()
    expect(result.current.indexing).toBe(false)
  })
})
