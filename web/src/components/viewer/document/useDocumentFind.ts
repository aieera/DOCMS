// Find in document (spec 7.6): the matches of a query in the text of the document being viewed, from
// whichever text the viewer has for it. Which text that is, is `useFindSource`'s decision (it reads
// the viewer); this hook takes the source as a value, so a bar can be driven without a viewer.
import { useMemo, useState } from 'react'

import { searchIndexed, type FindMatch, type Indexed, type RenderData } from './findText'
import { useKept } from './useKept'
import { usePdfText } from './usePdfText'
import { useTextIndex } from './useTextIndex'

/** The text find searches, and what it can do with a match. */
export type FindSource =
  /** The original PDF: pdf.js's own text, marked in the text layer. */
  | { kind: 'pdf'; versionId: string }
  /** OCR text as shown (a reviewer's correction replaces the engine's). `navOnly`: the canvas cannot show it (the watermarked copy is an image), so matches only turn the page. */
  | { kind: 'ocr'; pages: readonly string[]; navOnly: boolean }
  /** OCR text as the engine read it: what the word boxes index, so redaction can place a match (PF-11). */
  | { kind: 'ocr-raw'; pages: readonly string[] }
  /** A stored text file: one page. */
  | { kind: 'text'; pages: readonly string[] }
  /** The text could not be had (the OCR result or the stored file failed to load, the PDF failed to open): nothing to search, and the bar says so. */
  | { kind: 'unavailable' }

export interface DocumentFind {
  /** In reading order, at most 1000. */
  matches: FindMatch[]
  /** More than 1000 matches exist. */
  capped: boolean
  /** The PDF's text is still being read: more matches may turn up. */
  indexing: boolean
  /** What the text layer is drawn from (`usePageTextRenderer`). Only for a PDF source with matches. */
  renderData: FindRenderData | null
}

/** `RenderData` of a PDF's matches, and the version whose text they are offsets into. */
export interface FindRenderData extends RenderData {
  version: string
}

const NO_PAGE: Indexed = { folded: '', map: [], length: 0 }

/** The same matches, found again: nothing for the viewer to redraw. */
function sameFound(a: { matches: FindMatch[]; capped: boolean }, b: { matches: FindMatch[]; capped: boolean }): boolean {
  if (a.capped !== b.capped || a.matches.length !== b.matches.length) return false
  return a.matches.every((m, i) => m.page === b.matches[i].page && m.start === b.matches[i].start && m.end === b.matches[i].end)
}

// The starts of a page are one array for good, so identity is the comparison.
function sameRenderData(a: FindRenderData | null, b: FindRenderData | null): boolean {
  if (a === null || b === null) return a === b
  if (a.version !== b.version || a.ranges.size !== b.ranges.size || a.starts.size !== b.starts.size) return false
  for (const [page, starts] of a.starts) if (b.starts.get(page) !== starts) return false
  for (const [page, list] of a.ranges) {
    const other = b.ranges.get(page)
    if (!other || other.length !== list.length || list.some((r, i) => r[0] !== other[i][0] || r[1] !== other[i][1])) return false
  }
  return true
}

/**
 * The matches of `query` in `source`. For a text source (`ocr`, `ocr-raw`, `text`) `pages` must be
 * referentially stable: memoise it (`useFindSource` does). The pages are folded whenever the array
 * changes, and a new array on every render would fold every render, hand a new result to
 * `FindBar`'s `onResult` each time, and loop through whatever state that sets.
 */
export function useDocumentFind(source: FindSource | null, query: string): DocumentFind {
  const pdfVersion = source?.kind === 'pdf' ? source.versionId : null
  const pdfText = usePdfText(pdfVersion)

  // A text source is folded only once there is something to search for, and then for good
  // (clearing the field does not throw the work away), a slice at a time (A-M2). The PDF is folded
  // page by page as it is read.
  const [searched, setSearched] = useState(false)
  if (!searched && query.trim() !== '') setSearched(true)
  const textPages = source !== null && source.kind !== 'pdf' && source.kind !== 'unavailable' ? source.pages : null
  const text = useTextIndex(textPages, searched)
  const pages = useMemo<readonly Indexed[]>(
    // `Array.from` fills the holes of a page list that is still being read.
    () => (textPages ? text.pages : Array.from(pdfText.pages, (p) => p?.index ?? NO_PAGE)),
    [textPages, text.pages, pdfText.pages],
  )
  // Every tick hands over new pages, mostly with nothing new found in them: those keep the old
  // result, so the viewer is not told (and does not redraw) for nothing (A-M3).
  const foundNow = useMemo(() => searchIndexed(pages, query), [pages, query])
  const found = useKept(foundNow, sameFound)

  // What the text layer needs: the ranges to mark and where the items of those pages start. The
  // starts of a page are read once and never replaced, so the data changes only when the matches do
  // or a page with a match is read; a tick that adds nothing for them leaves it as it was.
  const renderDataNow = useMemo<FindRenderData | null>(() => {
    if (pdfVersion === null || found.matches.length === 0) return null
    const ranges = new Map<number, Array<readonly [number, number]>>()
    for (const m of found.matches) {
      const list = ranges.get(m.page)
      if (list) list.push([m.start, m.end])
      else ranges.set(m.page, [[m.start, m.end]])
    }
    const starts = new Map<number, readonly number[]>()
    for (const page of ranges.keys()) {
      const itemStarts = pdfText.pages[page - 1]?.itemStarts
      if (itemStarts) starts.set(page, itemStarts)
    }
    return { version: pdfVersion, ranges, starts }
  }, [pdfVersion, found, pdfText.pages])
  const renderData = useKept(renderDataNow, sameRenderData)

  const indexing = pdfText.indexing || text.folding
  return useMemo(
    () => ({ matches: found.matches, capped: found.capped, indexing, renderData }),
    [found, indexing, renderData],
  )
}
