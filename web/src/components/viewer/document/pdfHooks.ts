// What the viewer reads from the PDF source: the loaded document, one page's geometry, and the
// signed URL of the file. The context and hooks live here, in a .ts file beside PdfSource.tsx, so
// the component file exports components only (PF-23: no react-refresh warning).
import { createContext, useContext, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PDFDocumentProxy } from 'pdfjs-dist'

import { getDownloadURL } from '@/api/documents'

/**
 * The pdf.js options, a module constant so the object is stable. An untrusted PDF gets no eval.
 * `disableAutoFetch` keeps pdf.js to the pages it is asked for where the source answers range
 * requests (a presigned object-store URL); decrypt-stream, which serves every envelope-encrypted
 * file, answers none, so there the whole file is downloaded before a page can be drawn. The
 * character maps, standard fonts, JPEG 2000 decoder (wasm) and ICC profiles (CMYK and ICC-based
 * colour) are same-origin files that `scripts/copy-pdfjs-assets.mjs` puts in `public/pdfjs/`.
 */
export const PDF_OPTIONS = {
  isEvalSupported: false,
  disableAutoFetch: true,
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
} as const

export type PdfStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface PdfState {
  pdf: PDFDocumentProxy | null
  numPages: number
  status: PdfStatus
  /** The version `pdf` belongs to; null unless ready. A refreshed signed URL swaps `pdf`, not this. */
  versionId: string | null
}

export const IDLE_PDF: PdfState = { pdf: null, numPages: 0, status: 'idle', versionId: null }
export const LOADING_PDF: PdfState = { pdf: null, numPages: 0, status: 'loading', versionId: null }
export const FAILED_PDF: PdfState = { pdf: null, numPages: 0, status: 'error', versionId: null }

export const PdfContext = createContext<PdfState>(IDLE_PDF)

/** The PDF the nearest `PdfSourceProvider` loaded; idle outside one. */
export function usePdf(): PdfState {
  return useContext(PdfContext)
}

export interface PageGeometry {
  /** The page at scale 1, rotation applied: what its box measures in PDF points. */
  width: number
  height: number
  rotate: number
  view: number[]
  /** The page's `/UserUnit` (1 for nearly every PDF); redaction refuses a page where it is not 1. */
  userUnit: number
}

/**
 * One page's unscaled size, rotation and view box; null until pdf.js has the page. The geometry of
 * a page stays while a refreshed signed URL swaps the document for the same version (the file is the
 * same), so the frame and anything drawn over it keep their shape; another version starts afresh.
 */
export function usePageGeometry(page: number): PageGeometry | null {
  const { pdf, versionId } = usePdf()
  const [loaded, setLoaded] = useState<{ versionId: string; page: number; geometry: PageGeometry } | null>(null)

  useEffect(() => {
    if (!pdf || versionId === null) return
    let live = true
    pdf
      .getPage(page)
      .then((p) => {
        if (!live) return
        const { width, height } = p.getViewport({ scale: 1 })
        setLoaded({ versionId, page, geometry: { width, height, rotate: p.rotate, view: p.view, userUnit: p.userUnit ?? 1 } })
      })
      .catch(() => {
        // A page that cannot be read has no geometry; the canvas reports the failure itself.
      })
    return () => {
      live = false
    }
  }, [pdf, versionId, page])

  return versionId !== null && loaded?.versionId === versionId && loaded.page === page ? loaded.geometry : null
}

/**
 * Gives pdf.js back what it decoded for a drawn page (its operator list and full-resolution images)
 * once the page is no longer drawn here: `page` changes, `drawn` turns false, or the caller unmounts.
 * pdf.js keeps that data until `cleanup()`, and react-pdf calls it only before drawing the same page
 * again, so without this a long scan read front to back holds a bitmap per page visited. It is safe
 * while another view of the page is still rendering (pdf.js waits for the render to finish), and the
 * pixels already painted on a canvas stay. A page that cannot be read (a destroyed document, which
 * throws at the call or rejects) is ignored: the release never throws.
 */
export function useReleasePage(pdf: PDFDocumentProxy | null, page: number, drawn: boolean): void {
  useEffect(() => {
    if (!pdf || !drawn) return
    return () => {
      // pdf.js `getPage` throws at the call (it does not reject) once a document's `destroy()` has
      // settled, and an error thrown out of an effect's cleanup replaces the viewer with an error
      // screen. A refreshed URL swaps the document and releases the old one's page after the new one
      // shows, so the call is guarded as well as its promise.
      try {
        pdf
          .getPage(page)
          .then((p) => {
            p.cleanup()
          })
          .catch(() => {})
      } catch {
        // Destroyed: nothing is held to give back.
      }
    }
  }, [pdf, page, drawn])
}

/**
 * The signed URL of a version's file. It expires in about ten minutes, so it is refetched when the
 * tab regains focus once it is five minutes old.
 */
export function useSignedUrl(documentId: string, versionId?: string) {
  return useQuery({
    queryKey: ['download-url', documentId, versionId],
    queryFn: () => getDownloadURL(documentId, versionId ?? ''),
    enabled: !!versionId,
    refetchOnWindowFocus: true,
    staleTime: 5 * 60_000,
  })
}
