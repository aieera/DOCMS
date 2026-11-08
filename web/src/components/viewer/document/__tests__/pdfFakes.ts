// A stand-in for pdf.js's PDFDocumentProxy: just what the viewer reads (numPages, getPage with
// getViewport, rotate and view). pdf.js itself cannot be imported in jsdom (DOMMatrix, PF-9), so
// every test of the PDF side mocks `react-pdf` and hands the provider one of these.
import { vi } from 'vitest'

import type { PdfState } from '../pdfHooks'

export interface FakePage {
  getViewport: (o: { scale: number }) => { width: number; height: number }
  rotate: number
  view: number[]
  /** pdf.js's `/UserUnit`; absent reads as 1. */
  userUnit?: number
  /** pdf.js releases the page's decoded data (operator list, images). */
  cleanup?: () => boolean
}

export function fakePage(width = 612, height = 792, rotate = 0): FakePage {
  return {
    getViewport: ({ scale }) => ({ width: width * scale, height: height * scale }),
    rotate,
    view: [0, 0, width, height],
  }
}

export function fakePdf(numPages: number, page: FakePage = fakePage()) {
  return {
    numPages,
    getPage: vi.fn(async (_n: number): Promise<FakePage> => page),
  }
}

/** A PDF whose pages differ (rotation, crop): page n is `pages[n - 1]`; a page past the end rejects. */
export function pagedPdf(pages: FakePage[]) {
  return {
    numPages: pages.length,
    getPage: async (n: number): Promise<FakePage> => {
      const page = pages[n - 1]
      if (!page) throw new Error(`no page ${n}`)
      return page
    },
  }
}

/**
 * A PDF of `numPages` pages, each its own page object whose `cleanup` is a mock: `pages[n - 1]` is
 * page n, and the same object comes back every time it is asked for (pdf.js caches its page proxies).
 */
export function cleanablePdf(numPages: number) {
  const pages = Array.from({ length: numPages }, () => ({ ...fakePage(), cleanup: vi.fn(() => true) }))
  return {
    pages,
    pdf: {
      numPages,
      getPage: vi.fn(async (n: number) => {
        const page = pages[n - 1]
        if (!page) throw new Error(`no page ${n}`)
        return page
      }),
    },
  }
}

/** What `usePdf()` returns once `pdf` has loaded for `versionId`, for a test that provides `PdfContext` itself. */
export function pdfState(pdf: ReturnType<typeof pagedPdf>, versionId = 'v1'): PdfState {
  return { pdf: pdf as unknown as PdfState['pdf'], numPages: pdf.numPages, status: 'ready', versionId }
}

/** A promise the test settles by hand, to put a load in flight and land it at a chosen moment. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
