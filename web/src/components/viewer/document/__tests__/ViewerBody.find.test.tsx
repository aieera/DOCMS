// ViewerBody's find wiring, read end to end (final review A-M3, A-M9): the renderer PageCanvas draws
// the text layer from, and where a new query takes the reader.
import { useMemo, useRef, useState } from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// pdf.js touches DOMMatrix at import time and fails in jsdom (PF-9): react-pdf is replaced, and the
// Page stand-in records every set of props it was given.
const pages = vi.hoisted(() => ({ renders: [] as Array<Record<string, any>> }))
vi.mock('react-pdf', async () => {
  const { createElement } = await import('react')
  return {
    pdfjs: { GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() },
    Page: (p: Record<string, any>) => {
      pages.renders.push(p)
      return createElement('div', { 'data-testid': 'pdf-page', 'data-page': p.pageNumber })
    },
  }
})
vi.mock('@/lib/pdfWorker', () => ({}))

import { server } from '@/test/mocks/server'
import { PdfContext, type PdfState } from '../pdfHooks'
import { RedactionBurnProvider } from '../redactionBurn'
import { useRedactionDraft } from '../useRedactionDraft'
import type { ViewerState } from '../useViewerState'
import { ViewerBody } from '../ViewerBody'
import { ViewerProvider, useViewer } from '../ViewerContext'
import { fakePage } from './pdfFakes'
import { renderInViewer } from './viewerTestUtils'

const MARK = (start: number) =>
  `<mark class="rounded-[2px] bg-chart-5/35 text-inherit data-[current=true]:ring-2 data-[current=true]:ring-chart-5" data-find="${start}">`

// A document whose pages hold one line each: `hits` pages say "one two", the others "filler n".
function textPdf(numPages: number, hits: number[]): PdfState {
  const pdf = {
    numPages,
    getPage: async (n: number) => ({
      ...fakePage(),
      getTextContent: async () => ({
        items: [{ str: hits.includes(n) ? 'one two' : `filler ${n}`, hasEOL: true }, { str: 'end', hasEOL: false }],
      }),
    }),
  }
  return { pdf: pdf as never, numPages, status: 'ready', versionId: 'v1' }
}

type Patch = Parameters<ViewerState['set']>[0]

// The viewer's state follows `set`, as the URL would; the test's mock hears every patch too.
function Harness({ pdf }: { pdf: PdfState }) {
  const outer = useViewer()
  const outerSet = outer.state.set
  const [page, setPage] = useState(outer.state.page)
  const state = useMemo<ViewerState>(
    () => ({
      ...outer.state,
      page,
      set: (patch: Patch) => {
        outerSet(patch)
        if (patch.page !== undefined) setPage(patch.page)
      },
    }),
    [outer.state, outerSet, page],
  )
  const draft = useRedactionDraft(outer.versionId)
  const rootRef = useRef<HTMLDivElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  return (
    <PdfContext.Provider value={pdf}>
      <RedactionBurnProvider documentId={outer.documentId}>
        <ViewerProvider value={{ ...outer, state }}>
          <div ref={rootRef}>
            <button type="button" onClick={() => state.set({ page: 22 })}>
              Go to 22
            </button>
            <button type="button" onClick={() => state.set({ page: 23 })}>
              Go to 23
            </button>
            <ViewerBody draft={draft} rootRef={rootRef} sectionRef={sectionRef as never} />
          </div>
        </ViewerProvider>
      </RedactionBurnProvider>
    </PdfContext.Provider>
  )
}

// Idle callbacks the test runs by hand, one tick (10 pages) at a time.
let idle: Array<{ id: number; cb: () => void }>
beforeEach(() => {
  // The canvas fetches the file's signed URL, and shows "unavailable" if that fails.
  server.use(http.get('*/api/v1/storage/downloads/d1/v1', () => HttpResponse.json({ url: 'https://s/signed', expires_at: '' })))
  pages.renders = []
  idle = []
  let next = 1
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
    const id = next++
    idle.push({ id, cb })
    return id
  })
  vi.stubGlobal('cancelIdleCallback', (id: number) => {
    idle = idle.filter((i) => i.id !== id)
  })
})
afterEach(() => {
  // Unmounting cancels the idle callbacks, so it has to happen while the stubs are still there.
  cleanup()
  vi.unstubAllGlobals()
})
async function tick() {
  const next = idle.shift()
  if (!next) throw new Error('no idle callback is waiting')
  await act(async () => {
    next.cb()
  })
}

const OPTS = { state: { thumbs: false, inspector: false }, copy: 'original' as const }
const item = (pageNumber: number, str = 'one two') => ({ pageIndex: pageNumber - 1, pageNumber, itemIndex: 0, str }) as never
const shown = () => pages.renders[pages.renders.length - 1]

async function openFind(user: ReturnType<typeof userEvent.setup>, query: string) {
  await screen.findByTestId('pdf-page')
  await user.click(screen.getByRole('button', { name: 'Find in document' }))
  await user.type(await screen.findByRole('searchbox', { name: 'Find in document' }), query)
}

describe('ViewerBody, find (A-M3)', () => {
  it('leaves the text layer alone while matches turn up on pages far from the one shown', async () => {
    const user = userEvent.setup()
    renderInViewer(<Harness pdf={textPdf(25, [1, 22])} />, OPTS)
    await openFind(user, 'two')
    await tick() // pages 1-10: page 1 matches
    await waitFor(() => expect(shown().customTextRenderer).toBeTypeOf('function'))
    const first = shown().customTextRenderer
    expect(first(item(1))).toBe(`one ${MARK(4)}two</mark>`)

    await tick() // pages 11-20
    await tick() // pages 21-25: page 22 matches too
    expect(await screen.findByText('1 of 2')).toBeInTheDocument()
    // The renderer is the same function: react-pdf does not draw page 1's text layer again.
    expect(shown().customTextRenderer).toBe(first)
  })

  it('hands the page it turns to the renderer for that page in the same render', async () => {
    const user = userEvent.setup()
    renderInViewer(<Harness pdf={textPdf(25, [1, 22])} />, OPTS)
    await openFind(user, 'two')
    await tick()
    await tick()
    await tick()
    await screen.findByText('1 of 2')

    pages.renders = []
    await user.click(screen.getByRole('button', { name: 'Go to 22' }))
    await waitFor(() => expect(shown().pageNumber).toBe(22))
    // The first time page 22 is drawn it already has its marks; page 22 has no wait for a state in between.
    const first22 = pages.renders.find((p) => p.pageNumber === 22)!
    expect(first22.customTextRenderer(item(22))).toBe(`one ${MARK(4)}two</mark>`)
  })

  it('has no renderer on a page without a match', async () => {
    const user = userEvent.setup()
    renderInViewer(<Harness pdf={textPdf(25, [1, 22])} />, OPTS)
    await openFind(user, 'two')
    await tick()
    await tick()
    await tick()
    await screen.findByText('1 of 2')
    await user.click(screen.getByRole('button', { name: 'Go to 23' }))
    await waitFor(() => expect(shown().pageNumber).toBe(23))
    expect(shown().customTextRenderer).toBeUndefined()
  })
})

describe('ViewerBody, find (A-M9)', () => {
  it('takes a new query to the first match at or after the page being read', async () => {
    const user = userEvent.setup()
    const { set } = renderInViewer(<Harness pdf={textPdf(25, [3, 22, 24])} />, { ...OPTS, state: { ...OPTS.state, page: 23 } })
    await openFind(user, 'two')
    // The pages are read from the top: until one at or after page 23 turns up, the bar does not choose.
    await tick() // 1-10: page 3
    await tick() // 11-20
    expect(set).not.toHaveBeenCalledWith({ page: 3 })
    await tick() // 21-25: pages 22 and 24
    await waitFor(() => expect(set).toHaveBeenCalledWith({ page: 24 }))
    expect(await screen.findByText('3 of 3')).toBeInTheDocument()
  })
})
