// What the viewer offers for each kind of file (spec §7.2): the canvas it draws, and whether it has
// pages, zoom, thumbnails, a watermarked copy, a text mode, redaction and find. One function, so the
// toolbar, the canvas, the keyboard and the inspector all ask the same question.
import { can } from '@/lib/capabilities'
import type { ViewerMode } from './viewerSearch'

export type DocKind = 'pdf' | 'image' | 'video' | 'audio' | 'text' | 'office' | 'other'

export interface TypeCaps {
  kind: DocKind
  /** The canvas component the preview mode draws; `empty` is a document with no version yet. */
  canvas: 'pdf' | 'image' | 'video' | 'audio' | 'editor' | 'office' | 'other' | 'empty'
  /** Has numbered pages (the pager and the page keys). */
  pages: boolean
  zoom: boolean
  /** Has the page thumbnail rail. */
  thumbs: boolean
  /** Can show an original and a watermarked copy (when the watermark status allows it). */
  copies: boolean
  /** Text mode shows OCR text (`ocr`) or the stored text file (`stored`); false hides the mode. */
  textMode: 'ocr' | 'stored' | false
  /** `full` draws regions and finds text to redact (PDF); `queue` reviews the suggestions only. */
  redaction: 'full' | 'queue' | false
  /** Where find searches: the PDF's own text layer, or the text mode's text. */
  find: 'pdf' | 'text-mode' | false
}

/** The watermark status of the current version, as `useWatermark` reports it. */
export type WatermarkInfo = {
  status: 'loading' | 'ready' | 'processing' | 'failed' | 'none'
  pageCount: number
}

/** The Office types the co-authoring editor opens (docx, xlsx, pptx and the three legacy ones). */
export const OFFICE_MIMES: ReadonlySet<string> = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // docx
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // xlsx
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', // pptx
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
])

const NONE = {
  pages: false,
  zoom: false,
  thumbs: false,
  copies: false,
  textMode: false,
  redaction: false,
  find: false,
} as const

function kindOf(mime: string, docType: string | null | undefined): DocKind {
  if (docType === 'note' || docType === 'wiki') return 'text'
  if (mime === 'application/pdf' || mime.endsWith('/pdf')) return 'pdf'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('text/')) return 'text'
  if (OFFICE_MIMES.has(mime)) return 'office'
  return 'other'
}

/**
 * `hasVersion` is false for a document with no uploaded file: every kind but text then shows the
 * empty canvas and offers nothing. A note, a wiki page or a `text/*` file keeps the editor canvas
 * (a new note has no version until its first save), but has no text to extract, redact or search
 * yet.
 */
export function typeCapsOf(mime: string | null | undefined, docType?: string | null, hasVersion = true): TypeCaps {
  const normalised = (mime ?? '').split(';')[0].trim().toLowerCase()
  const kind = kindOf(normalised, docType)

  if (kind === 'text') {
    if (!hasVersion) return { kind, canvas: 'editor', ...NONE }
    return { kind, canvas: 'editor', ...NONE, textMode: 'stored', redaction: 'queue', find: 'text-mode' }
  }
  if (!hasVersion) return { kind, canvas: 'empty', ...NONE }

  switch (kind) {
    case 'pdf':
      return { kind, canvas: 'pdf', pages: true, zoom: true, thumbs: true, copies: true, textMode: 'ocr', redaction: 'full', find: 'pdf' }
    case 'image':
      return { kind, canvas: 'image', ...NONE, zoom: true, textMode: 'ocr', redaction: 'queue', find: 'text-mode' }
    case 'video':
      return { kind, canvas: 'video', ...NONE }
    case 'audio':
      return { kind, canvas: 'audio', ...NONE }
    case 'office': {
      // No pages, zoom or thumbnails until the preview service is reachable from the browser: the
      // `viewer.officePreview` capability (BB-406) turns all three on together.
      const preview = can('viewer.officePreview')
      return { kind, canvas: 'office', ...NONE, pages: preview, zoom: preview, thumbs: preview, textMode: 'ocr', redaction: 'queue', find: 'text-mode' }
    }
    default:
      return { kind, canvas: 'other', ...NONE, textMode: 'ocr', redaction: 'queue', find: 'text-mode' }
  }
}

/** The mode to show: the requested one when the type supports it, else preview. */
export function resolveMode(requested: ViewerMode | undefined, caps: TypeCaps): ViewerMode {
  if (requested === 'text' && caps.textMode !== false) return 'text'
  if (requested === 'redact' && caps.redaction !== false) return 'redact'
  return 'preview'
}
