// The small pieces of state behind `ViewerBody` that are not about what it draws: how many pages
// the document has, where a turned page is scrolled to, focus going back to a panel's toggle, and
// the find marks on the PDF's text layer (the renderer for the page shown, the current match). Plain
// hooks in a .ts file (PF-23).
import { useEffect, useLayoutEffect, useMemo, useRef, type FocusEvent, type RefObject } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CustomTextRenderer } from 'react-pdf/dist/shared/types.js'

import { getOCR } from '@/api/ocr'

import { makeTextRenderer, type FindMatch } from './findText'
import { usePdf } from './pdfHooks'
import type { FindRenderData } from './useDocumentFind'
import { useKept } from './useKept'
import { useViewer } from './ViewerContext'

export interface ViewerPages {
  /** pdf.js's page count, else the watermarked copy's, else OCR's, else 1. */
  count: number
  /**
   * Whether `count` is the document's: false while a PDF is still loading (a deep link to page 9 is
   * then trusted, not snapped to page 1 before the count arrives).
   */
  known: boolean
}

/** How many pages the viewer's document has (read inside the `PdfSourceProvider`, when there is one). */
export function useViewerPages(): ViewerPages {
  const { caps, wm, documentId, versionId } = useViewer()
  const { numPages, status } = usePdf()
  // The OCR result's own query (the failure banner and Text mode read the same key): one request.
  const ocr = useQuery({
    queryKey: ['ocr', documentId, versionId],
    queryFn: () => getOCR(documentId, versionId!),
    enabled: Boolean(versionId),
  })

  const pdfCount = status === 'ready' ? numPages : 0
  const wmCount = wm.status === 'ready' ? wm.pageCount : 0
  const ocrCount = ocr.data?.total_pages ?? 0
  const count = pdfCount || wmCount || ocrCount || 1

  let known: boolean
  if (!versionId) known = true
  else if (caps.kind === 'pdf') known = pdfCount > 0 || wmCount > 0 || (status === 'error' && !ocr.isPending)
  else known = !ocr.isPending

  return useMemo(() => ({ count, known }), [count, known])
}

/**
 * A page turn starts the canvas at the top of the new page, whoever turned it (the pager, a
 * thumbnail, find, a key). PageUp is the one exception: it lands at the end of the previous page,
 * so reading backwards with PageUp shows every part of every page. `onTurn` is the keyboard's
 * `onTurn` option; `canvasRef` the scrolling region.
 */
export function useTurnScroll(page: number, canvasRef: RefObject<HTMLElement | null>) {
  const landing = useRef<'start' | 'end'>('start')
  useLayoutEffect(() => {
    const el = canvasRef.current
    if (el) el.scrollTop = landing.current === 'end' ? el.scrollHeight : 0
    landing.current = 'start'
  }, [page, canvasRef])
  return useMemo(
    () => ({
      onTurn: (edge: 'start' | 'end') => {
        landing.current = edge
      },
    }),
    [],
  )
}

/**
 * Focus goes back to a panel's toggle when the panel hides while it holds focus (spec §12), instead
 * of dropping to <body>. Spread the handlers on a wrapper around the panel. A blur towards nowhere
 * (the panel's own removal, the window losing focus) does not count as leaving: only focus moving
 * to another element does.
 */
export function useFocusReturn(shown: boolean, toggleRef: RefObject<HTMLElement | null>) {
  const holds = useRef(false)
  useLayoutEffect(() => {
    if (shown || !holds.current) return
    holds.current = false
    const active = document.activeElement
    if (active === null || active === document.body) toggleRef.current?.focus()
  }, [shown, toggleRef])
  return useMemo(
    () => ({
      onFocus: () => {
        holds.current = true
      },
      onBlur: (e: FocusEvent<HTMLElement>) => {
        const next = e.relatedTarget
        if (next instanceof Node && !e.currentTarget.contains(next)) holds.current = false
      },
    }),
    [],
  )
}

/**
 * Marks the find bar's current match on the PDF's text layer and scrolls it into view. The text
 * layer draws every match as `<mark data-find="{start}">` (findText.ts) and is drawn again
 * whenever pdf.js re-renders the page, so the marking is re-applied on every change under the
 * canvas. Each visit (`current` is a new object per step) scrolls once.
 */
export function useCurrentPdfMatch(canvasRef: RefObject<HTMLElement | null>, current: FindMatch | null | undefined) {
  useEffect(() => {
    const region = canvasRef.current
    if (!region || !current) return
    let scrolled = false
    const apply = () => {
      for (const mark of region.querySelectorAll('mark[data-current]')) mark.removeAttribute('data-current')
      const marks = region.querySelectorAll<HTMLElement>(`mark[data-find="${current.start}"]`)
      for (const mark of marks) mark.setAttribute('data-current', 'true')
      if (!scrolled && marks.length > 0) {
        scrolled = true
        marks[0].scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
    apply()
    // Attributes are not watched, so marking does not call itself again.
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(apply)
    observer?.observe(region, { childList: true, subtree: true })
    return () => {
      observer?.disconnect()
      for (const mark of region.querySelectorAll('mark[data-current]')) mark.removeAttribute('data-current')
    }
  }, [canvasRef, current])
}

/**
 * The function that draws the find matches into the text layer of `page`, or undefined when that
 * page has none (or its items are not read yet). react-pdf draws the whole text layer again each
 * time this function changes, so it is made for the page on screen, in the same render that turns
 * the page, and keyed on that page's ranges: matches turning up on other pages while the document
 * is still being read leave it as it is (A-M3). The version is part of the key because the same
 * ranges in another version's text are other letters.
 */
export function usePageTextRenderer(
  find: { renderData: FindRenderData | null } | null,
  page: number,
): CustomTextRenderer | undefined {
  const data = find?.renderData ?? null
  const ranges = data?.ranges.get(page)
  const starts = data?.starts.get(page)
  const shown =
    data && ranges && starts
      ? { key: `${data.version}|${starts.length}|${ranges.map(([s, e]) => `${s}-${e}`).join(',')}`, page, ranges, starts }
      : null
  const kept = useKept(shown, (a, b) => a?.key === b?.key && a?.page === b?.page)
  return useMemo(() => {
    if (!kept) return undefined
    const own = { ranges: new Map([[kept.page, kept.ranges]]), starts: new Map([[kept.page, kept.starts]]) }
    return makeTextRenderer(() => own)
  }, [kept])
}
