// The text of the PDF being viewed, page by page, for find. pdf.js hands it out page at a time, so it
// is read 10 pages per idle tick: a 400-page contract never freezes the viewer. Matches can be shown
// as soon as the first pages are in; `indexing` says whether more may come.
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { PDFDocumentProxy } from 'pdfjs-dist'

import { indexText, pdfPageText, type Indexed } from './findText'
import { usePdf } from './pdfHooks'

const PAGES_PER_TICK = 10
// Where the main thread is never idle, a tick still runs after this long.
const IDLE_TIMEOUT_MS = 1000

/** What the query cache keeps of a page: its text, and where each text-layer item starts in it. */
export interface PdfPageText {
  text: string
  itemStarts: number[]
}

/** A page read, with its text folded for searching. */
export interface PdfTextPage extends PdfPageText {
  index: Indexed
}

export const pdfTextKey = (versionId: string) => ['pdf-text', versionId] as const

const NO_PAGES: readonly (PdfTextPage | undefined)[] = []

interface Run {
  versionId: string | null
  /** By page; a page not read yet (or unreadable) is absent. */
  pages: readonly (PdfTextPage | undefined)[]
  done: boolean
}

/** Runs `work` when the thread is idle; the returned function cancels it. */
export function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(() => work(), { timeout: IDLE_TIMEOUT_MS })
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(work, 0)
  return () => clearTimeout(id)
}

async function readPage(pdf: PDFDocumentProxy, n: number): Promise<PdfPageText> {
  const content = await (await pdf.getPage(n)).getTextContent()
  // react-pdf draws the text layer from these same items (no marked content was asked for), and
  // names an item by its place in them: the places have to agree.
  return pdfPageText(content.items.map((item) => ('str' in item ? item : { str: '' })))
}

/**
 * The text of version `versionId` of the PDF the nearest provider loaded, read in the background
 * and cached per version under `['pdf-text', versionId]`. `null` reads nothing. Switching version
 * stops the reading of the old one. The reading is keyed on the `pdf` identity: a refreshed signed
 * URL swaps the document for the same version and destroys the old one, so a call in flight on it can
 * reject; that page is read again from the new document, and the pages already read stay read.
 */
export function usePdfText(versionId: string | null): { pages: readonly (PdfTextPage | undefined)[]; indexing: boolean } {
  const { pdf, versionId: pdfVersion, status } = usePdf()
  const client = useQueryClient()
  const [run, setRun] = useState<Run>({ versionId: null, pages: NO_PAGES, done: false })
  const kept = useRef<{ versionId: string; pages: (PdfTextPage | undefined)[] } | null>(null)

  useEffect(() => {
    if (versionId === null || pdf === null || pdfVersion !== versionId) return
    if (kept.current?.versionId !== versionId) kept.current = { versionId, pages: [] }
    const pages = kept.current.pages
    const total = pdf.numPages
    const cached = client.getQueryData<PdfPageText[]>(pdfTextKey(versionId))
    let cancelled = false
    let cancel = () => {}
    let cursor = 1

    const tick = () => {
      cancel = whenIdle(async () => {
        const batch: number[] = []
        for (; cursor <= total && batch.length < PAGES_PER_TICK; cursor++) {
          if (!pages[cursor - 1]) batch.push(cursor)
        }
        await Promise.all(
          batch.map(async (n) => {
            try {
              const read = cached?.[n - 1] ?? (await readPage(pdf, n))
              pages[n - 1] = { ...read, index: indexText(read.text) }
            } catch {
              // The document was destroyed under the call (the next run reads this page again), or
              // the page cannot be read: either way it has no text for now.
            }
          }),
        )
        if (cancelled) return
        const done = cursor > total
        setRun({ versionId, pages: pages.slice(), done })
        if (!done) {
          tick()
          return
        }
        if (cached) return
        // Cached only whole: a document missing a page is read again the next time.
        for (let i = 0; i < total; i++) if (!pages[i]) return
        client.setQueryData<PdfPageText[]>(
          pdfTextKey(versionId),
          pages.map((p) => ({ text: p!.text, itemStarts: p!.itemStarts })),
        )
      })
    }
    tick()
    return () => {
      cancelled = true
      cancel()
    }
  }, [client, pdf, pdfVersion, versionId])

  const current = run.versionId === versionId
  return {
    pages: current ? run.pages : NO_PAGES,
    indexing: versionId !== null && status !== 'error' && !(current && run.done),
  }
}
