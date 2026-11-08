// The two pieces of state behind `PageCanvas` that are not about what it draws: how wide the page
// is, and whether pdf.js managed to draw it. Plain hooks in a .ts file (PF-23).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'

/** The page is this wide, in px, at 100 %. */
export const BASE_WIDTH = 560
const ZOOM_SETTLE_MS = 120
export const RENDER_TIMEOUT_MS = 12_000

/**
 * The page width for a zoom, and the width pdf.js draws at.
 *
 * At 100 % or less the page fits the room the scroll region has (it may not overflow a narrow
 * canvas); beyond 100 % the region scrolls. pdf.js draws at `renderWidth`, which follows `width`
 * 120 ms after it settles, so a zoom held down re-renders once; a CSS scale stands in for the wait.
 */
export function usePageWidth(zoom: number) {
  const regionRef = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = regionRef.current
    if (!el) return
    // The room inside the padding (symmetrical, so left and right are alike in both directions).
    const style = getComputedStyle(el)
    const measured = Math.floor(
      el.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0),
    )
    if (measured > 0) setRoom(measured)
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) setRoom(Math.floor(width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const wanted = Math.round((BASE_WIDTH * zoom) / 100)
  const fits = zoom <= 100
  const width = fits && room !== null ? Math.min(wanted, room) : wanted

  const [renderWidth, setRenderWidth] = useState(width)
  useEffect(() => {
    if (renderWidth === width) return
    const id = setTimeout(() => setRenderWidth(width), ZOOM_SETTLE_MS)
    return () => clearTimeout(id)
  }, [width, renderWidth])

  return { regionRef, width, renderWidth, fits }
}

/**
 * Whether pdf.js drew a page of a document: it said so (`rendered`), it said it could not
 * (`failed`), or it said nothing within 12 s while `watching` (a hung render). The caller watches
 * only once the document has loaded; a load that stalls is `PdfSourceProvider`'s to report. `result`
 * is null until one of those. It is per page and per document, so turning the page, or a reloaded
 * document, tries afresh.
 */
export function useRenderWatch(pageKey: string, pdf: PDFDocumentProxy | null, watching: boolean) {
  const [outcome, setOutcome] = useState<{ key: string; pdf: PDFDocumentProxy | null; ok: boolean } | null>(null)
  const result = outcome !== null && outcome.key === pageKey && outcome.pdf === pdf ? outcome.ok : null

  useEffect(() => {
    if (!watching || result !== null) return
    const id = setTimeout(() => setOutcome({ key: pageKey, pdf, ok: false }), RENDER_TIMEOUT_MS)
    return () => clearTimeout(id)
  }, [watching, pageKey, pdf, result])

  const rendered = useCallback(() => setOutcome({ key: pageKey, pdf, ok: true }), [pageKey, pdf])
  const failed = useCallback(() => setOutcome({ key: pageKey, pdf, ok: false }), [pageKey, pdf])
  return { result, rendered, failed }
}
