import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// BB-406 (Office page previews) is off in the catalogue; one test turns it on. `can` and `Capable`
// are replaced together: `Capable` calls the module's own `can`, which a spy on the export alone
// would not reach.
const capability = vi.hoisted(() => ({ officePreview: false }))
vi.mock('@/lib/capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/capabilities')>()
  const can = (cap: Parameters<typeof actual.can>[0]) => (cap === 'viewer.officePreview' ? capability.officePreview : actual.can(cap))
  return {
    ...actual,
    can,
    Capable: (p: { cap: Parameters<typeof actual.can>[0]; children: ReactNode; fallback?: ReactNode }) =>
      can(p.cap) ? p.children : (p.fallback ?? null),
  }
})

import { OFFICE_MIMES, resolveMode, typeCapsOf } from '../typeCaps'

afterEach(() => {
  capability.officePreview = false
})

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// The rows of spec §7.2.
describe('typeCapsOf', () => {
  it('PDF: pages, zoom, thumbnails, copies, OCR text, full redaction, PDF find', () => {
    expect(typeCapsOf('application/pdf')).toEqual({
      kind: 'pdf',
      canvas: 'pdf',
      pages: true,
      zoom: true,
      thumbs: true,
      copies: true,
      textMode: 'ocr',
      redaction: 'full',
      find: 'pdf',
    })
  })

  it.each(['image/png', 'image/jpeg', 'image/webp'])('%s: zoom only, OCR text, queue redaction, find in text mode', (mime) => {
    expect(typeCapsOf(mime)).toEqual({
      kind: 'image',
      canvas: 'image',
      pages: false,
      zoom: true,
      thumbs: false,
      copies: false,
      textMode: 'ocr',
      redaction: 'queue',
      find: 'text-mode',
    })
  })

  it('video: no zoom, no text, no redaction, no find', () => {
    expect(typeCapsOf('video/mp4')).toEqual({
      kind: 'video',
      canvas: 'video',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: false,
      redaction: false,
      find: false,
    })
  })

  it('audio: the same as video, on the audio canvas', () => {
    expect(typeCapsOf('audio/mpeg')).toEqual({
      kind: 'audio',
      canvas: 'audio',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: false,
      redaction: false,
      find: false,
    })
  })

  it('text/*: the editor canvas, stored text, queue redaction, find in text mode', () => {
    expect(typeCapsOf('text/markdown')).toEqual({
      kind: 'text',
      canvas: 'editor',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: 'stored',
      redaction: 'queue',
      find: 'text-mode',
    })
    expect(typeCapsOf('text/plain')).toMatchObject({ kind: 'text', canvas: 'editor', textMode: 'stored' })
  })

  it('ignores MIME parameters and case', () => {
    expect(typeCapsOf('Text/Plain; charset=utf-8')).toMatchObject({ kind: 'text', canvas: 'editor' })
    expect(typeCapsOf('APPLICATION/PDF')).toMatchObject({ kind: 'pdf', canvas: 'pdf' })
  })

  it.each(['note', 'wiki'])('a %s is a text document whatever its MIME, even before its first version', (docType) => {
    expect(typeCapsOf('', docType, false)).toMatchObject({ kind: 'text', canvas: 'editor' })
    expect(typeCapsOf(undefined, docType, false)).toMatchObject({ kind: 'text', canvas: 'editor' })
    expect(typeCapsOf('text/markdown', docType, true)).toMatchObject({ kind: 'text', canvas: 'editor', textMode: 'stored' })
  })

  it('a note without a version has nothing to extract, redact or search yet', () => {
    expect(typeCapsOf('', 'wiki', false)).toMatchObject({
      kind: 'text',
      canvas: 'editor',
      textMode: false,
      redaction: false,
      find: false,
    })
  })

  it('a plain file docType does not change the MIME reading', () => {
    expect(typeCapsOf('application/pdf', 'file')).toMatchObject({ kind: 'pdf', canvas: 'pdf' })
    expect(typeCapsOf('application/pdf', null)).toMatchObject({ kind: 'pdf', canvas: 'pdf' })
  })

  it('Office: its own card, no pages or zoom (BB-406), OCR text, queue redaction', () => {
    expect(typeCapsOf(DOCX)).toEqual({
      kind: 'office',
      canvas: 'office',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: 'ocr',
      redaction: 'queue',
      find: 'text-mode',
    })
  })

  it('Office with the preview capability on (BB-406): pages, zoom and thumbnails flip together, nothing else changes', () => {
    const off = typeCapsOf(DOCX)
    capability.officePreview = true
    const on = typeCapsOf(DOCX)
    expect(on).toEqual({ ...off, pages: true, zoom: true, thumbs: true })
    expect(on).toMatchObject({ kind: 'office', canvas: 'office', copies: false, textMode: 'ocr', redaction: 'queue', find: 'text-mode' })
    // The capability is for Office only, and a document with no version still offers nothing.
    expect(typeCapsOf('application/zip')).toMatchObject({ pages: false, zoom: false, thumbs: false })
    expect(typeCapsOf(DOCX, null, false)).toMatchObject({ canvas: 'empty', pages: false, zoom: false, thumbs: false })
  })

  it.each([...OFFICE_MIMES])('knows the Office type %s', (mime) => {
    expect(typeCapsOf(mime)).toMatchObject({ kind: 'office', canvas: 'office' })
  })

  it('anything else: the same card without Edit, OCR text, queue redaction', () => {
    expect(typeCapsOf('application/zip')).toEqual({
      kind: 'other',
      canvas: 'other',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: 'ocr',
      redaction: 'queue',
      find: 'text-mode',
    })
  })

  it('an empty or missing MIME with a version is an unknown file', () => {
    expect(typeCapsOf('')).toMatchObject({ kind: 'other', canvas: 'other' })
    expect(typeCapsOf(null)).toMatchObject({ kind: 'other', canvas: 'other' })
    expect(typeCapsOf(undefined)).toMatchObject({ kind: 'other', canvas: 'other' })
  })

  it.each([
    ['application/pdf', 'pdf'],
    ['image/png', 'image'],
    ['video/mp4', 'video'],
    ['audio/mpeg', 'audio'],
    [DOCX, 'office'],
    ['application/zip', 'other'],
  ] as const)('no version: %s shows the empty canvas and offers nothing', (mime, kind) => {
    expect(typeCapsOf(mime, null, false)).toEqual({
      kind,
      canvas: 'empty',
      pages: false,
      zoom: false,
      thumbs: false,
      copies: false,
      textMode: false,
      redaction: false,
      find: false,
    })
  })

  it('a text/* file without a version is still the editor (its content may be a note being created)', () => {
    expect(typeCapsOf('text/markdown', null, false)).toMatchObject({ kind: 'text', canvas: 'editor' })
  })

  it('has a version unless told otherwise', () => {
    expect(typeCapsOf('application/pdf', null, true)).toEqual(typeCapsOf('application/pdf'))
  })
})

describe('OFFICE_MIMES', () => {
  it('holds the six types the co-authoring editor opens', () => {
    expect(OFFICE_MIMES.size).toBe(6)
    expect(OFFICE_MIMES.has(DOCX)).toBe(true)
    expect(OFFICE_MIMES.has('application/msword')).toBe(true)
    expect(OFFICE_MIMES.has('application/pdf')).toBe(false)
  })
})

describe('resolveMode', () => {
  it('falls back to preview when the type has no text mode', () => {
    expect(resolveMode('text', typeCapsOf('video/mp4'))).toBe('preview')
    expect(resolveMode('text', typeCapsOf('audio/mpeg'))).toBe('preview')
  })

  it('falls back to preview when the type has no redaction', () => {
    expect(resolveMode('redact', typeCapsOf('video/mp4'))).toBe('preview')
    expect(resolveMode('redact', typeCapsOf('application/pdf', null, false))).toBe('preview')
  })

  it('keeps a mode the type supports', () => {
    expect(resolveMode('redact', typeCapsOf('application/pdf'))).toBe('redact')
    expect(resolveMode('text', typeCapsOf('application/pdf'))).toBe('text')
    expect(resolveMode('redact', typeCapsOf('image/png'))).toBe('redact')
    expect(resolveMode('text', typeCapsOf('text/markdown'))).toBe('text')
    expect(resolveMode('preview', typeCapsOf('application/pdf'))).toBe('preview')
  })

  it('opens in preview without a request', () => {
    expect(resolveMode(undefined, typeCapsOf('application/pdf'))).toBe('preview')
    expect(resolveMode(undefined, typeCapsOf('video/mp4'))).toBe('preview')
  })
})
