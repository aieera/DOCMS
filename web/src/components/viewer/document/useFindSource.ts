// Which text find searches right now, read from the viewer: the PDF's own text on the original copy,
// the OCR text where the canvas is an image (the watermarked copy) or in Text mode, the stored file
// for a text document. `null` while that text is not there yet, or when the viewer has no find;
// `{ kind: 'unavailable' }` when it was asked for and could not be had (final review A-M4).
import { useMemo } from 'react'

import { ocrPageTexts } from './findText'
import { usePdf } from './pdfHooks'
import { resolveMode } from './typeCaps'
import type { FindSource } from './useDocumentFind'
import { useOcr } from './useOcr'
import { useStoredText } from './storedText'
import { useViewer } from './ViewerContext'

const UNAVAILABLE: FindSource = { kind: 'unavailable' }

type Want = 'pdf' | 'ocr' | 'ocr-navigation' | 'ocr-raw' | 'text'

/**
 * `flavour: 'redact'` is the find of Find & redact: it searches the OCR text as the engine read it
 * (`text_content`), because the word boxes that place a match on the page index that text, not a
 * reviewer's correction (PF-11). Plain find searches what the viewer shows.
 */
export function useFindSource(flavour: 'find' | 'redact' = 'find'): FindSource | null {
  const { caps, state, copy, documentId, versionId } = useViewer()
  const mode = resolveMode(state.mode, caps)

  let want: Want | null = null
  if (versionId && caps.find) {
    if (flavour === 'redact') {
      want = caps.redaction === 'full' ? 'ocr-raw' : null
    } else if (mode === 'text') {
      want = caps.textMode === 'stored' ? 'text' : caps.textMode === 'ocr' ? 'ocr' : null
    } else if (caps.find === 'pdf') {
      // `copy` is null while the watermark status loads: the original is not the answer yet.
      want = copy === 'original' ? 'pdf' : copy === 'watermarked' ? 'ocr-navigation' : null
    }
  }

  // Each text is asked for only when it is the one wanted; the queries are the ones Text mode reads.
  const ocr = useOcr(documentId, want?.startsWith('ocr') ? versionId : undefined)
  const stored = useStoredText(documentId, want === 'text' ? versionId : undefined)
  const ocrPages = ocr.data?.pages
  const storedText = stored.data?.text
  // A text that failed to load and was never had (a later failed reading keeps what was read) is
  // gone for now: the bar says so instead of searching for ever. A PDF that could not be opened has
  // no text to read either.
  const ocrFailed = ocr.isError && !ocr.data
  const storedFailed = stored.isError && !stored.data
  const pdfFailed = usePdf().status === 'error'

  return useMemo<FindSource | null>(() => {
    switch (want) {
      case 'pdf':
        if (pdfFailed) return UNAVAILABLE
        return versionId ? { kind: 'pdf', versionId } : null
      case 'ocr':
      case 'ocr-navigation':
        if (ocrFailed) return UNAVAILABLE
        return ocrPages ? { kind: 'ocr', pages: ocrPageTexts(ocrPages, false), navOnly: want === 'ocr-navigation' } : null
      case 'ocr-raw':
        if (ocrFailed) return UNAVAILABLE
        return ocrPages ? { kind: 'ocr-raw', pages: ocrPageTexts(ocrPages, true) } : null
      case 'text':
        if (storedFailed) return UNAVAILABLE
        return storedText === undefined ? null : { kind: 'text', pages: [storedText] }
      default:
        return null
    }
  }, [want, versionId, ocrPages, storedText, ocrFailed, storedFailed, pdfFailed])
}
