// One pdf.js document per version, shared by the page canvas, the thumbnails, find and the
// redaction layer. It loads with `pdfjs.getDocument` and hands each consumer the document through
// context (deviation 17: spec 14 says one react-pdf `Document`; the viewer needs the
// PDFDocumentProxy itself, and react-pdf's `Page` accepts it as its `pdf` prop).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { pdfjs } from 'react-pdf'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
// W-1: bundled same-origin pdf.js worker (side-effect import).
import '@/lib/pdfWorker'

import { FAILED_PDF, IDLE_PDF, LOADING_PDF, PDF_OPTIONS, PdfContext, type PdfState } from './pdfHooks'

type Held = { versionId: string; pdf: PDFDocumentProxy; task: PDFDocumentLoadingTask }

/**
 * A load that receives no bytes for this long has stalled. Wall time alone says nothing: decrypt-
 * stream has no Range support, so a large PDF downloads whole before it resolves.
 */
const LOAD_STALL_MS = 20_000

/** destroy() also releases the document; it rejects only if the worker is already gone. */
function release(task: PDFDocumentLoadingTask): void {
  void Promise.resolve(task.destroy()).catch(() => {})
}

/**
 * Loads `url` for `versionId` and shares the document.
 *
 * A document belongs to its version: when the version changes, the URL goes to null or the provider
 * unmounts, it is destroyed and the status falls back to loading or idle.
 *
 * A new signed URL for the same version is a refresh, not a new document. Where the source answers
 * range requests (a presigned object-store URL), pdf.js fetches later pages by range against the
 * URL it was given (`disableAutoFetch`), so the URL must be replaced before it expires; decrypt-
 * stream answers no ranges and the file arrives whole. Either way the page on screen must not go
 * away while a refresh loads. The new document loads beside the current one, which stays `ready`;
 * when the new one resolves it is swapped in and the old one is destroyed. If it fails to load, the
 * old one stays and nothing is shown.
 *
 * A load that receives no bytes for 20 s has stalled: it is stopped, and a first load is a failure
 * (the canvas says the PDF cannot be displayed); a refresh is dropped like one that failed. Once
 * every byte is in, the time pdf.js takes to read the file is not counted.
 */
export function PdfSourceProvider({
  url,
  versionId,
  children,
}: {
  url: string | null
  versionId: string
  children: ReactNode
}) {
  const scope = url ? versionId : null
  const key = url ? `${versionId}\n${url}` : null
  // `held` is the document the effects own (what to destroy); `doc` is the same one for rendering.
  const held = useRef<Held | null>(null)
  const [doc, setDoc] = useState<Held | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)

  // The document's lifetime is its version's: leaving it destroys the document and forgets it, so
  // coming back to the same version loads afresh instead of finding a destroyed proxy.
  useEffect(() => {
    return () => {
      const current = held.current
      held.current = null
      if (current) release(current.task)
      setDoc(null)
    }
  }, [scope])

  useEffect(() => {
    if (!url || !key) return
    const task = pdfjs.getDocument({ url, ...PDF_OPTIONS })
    let live = true
    // Resolved, or stopped here: either way this effect does not release it again.
    let done = false
    let stall: ReturnType<typeof setTimeout> | undefined
    const watch = () => {
      clearTimeout(stall)
      stall = setTimeout(() => {
        if (done) return
        done = true
        release(task)
        // A refresh that stalls leaves the document on screen as it was.
        if (live && !held.current) setFailedKey(key)
      }, LOAD_STALL_MS)
    }
    task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
      if (total > 0 && loaded >= total) clearTimeout(stall)
      else watch()
    }
    watch()
    task.promise.then(
      (pdf) => {
        clearTimeout(stall)
        if (!live || done) return
        done = true
        const previous = held.current
        const next = { versionId, pdf, task }
        held.current = next
        setDoc(next)
        if (previous) release(previous.task)
      },
      () => {
        clearTimeout(stall)
        // A refresh that fails leaves the document on screen as it was.
        if (live && !held.current) setFailedKey(key)
      },
    )
    return () => {
      live = false
      clearTimeout(stall)
      // A load that was superseded is aborted; one that resolved belongs to the swap or the scope.
      if (!done) release(task)
      done = true
      setFailedKey(null)
    }
  }, [key, url, versionId])

  const value = useMemo<PdfState>(() => {
    if (!scope) return IDLE_PDF
    if (doc && doc.versionId === versionId) {
      return { pdf: doc.pdf, numPages: doc.pdf.numPages, status: 'ready', versionId }
    }
    return failedKey === key ? FAILED_PDF : LOADING_PDF
  }, [scope, doc, versionId, failedKey, key])

  return <PdfContext.Provider value={value}>{children}</PdfContext.Provider>
}
