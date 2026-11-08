import type { TFunction } from 'i18next'

import { fileKindOf, type FileKind } from '@/components/ui/FileIcon'
import { num } from '@/components/explorer/explorerItem'
import type { Document } from '@/types/api'

// What the file pane's header and its Details tab say about a file in the same words.

// Written out in full (not built from the kind) so each key can be found by searching for it.
const KIND_LABEL_KEYS: Partial<Record<FileKind, string>> = {
  pdf: 'explorer.kind.pdf',
  image: 'explorer.kind.image',
  text: 'explorer.kind.text',
  word: 'explorer.kind.word',
  sheet: 'explorer.kind.sheet',
  slides: 'explorer.kind.slides',
  video: 'explorer.kind.video',
  note: 'explorer.kind.note',
  wiki: 'explorer.kind.wiki',
  other: 'explorer.kind.other',
}

/** "PDF document", "Image"…: the catalogue's name for a file's kind (`File` for any kind it has no name for). */
export function fileKindLabel(doc: Document, t: TFunction): string {
  return t(KIND_LABEL_KEYS[fileKindOf(doc.mime_type, doc.doc_type)] ?? 'explorer.kind.other')
}

/** The page count and the pixel size of a file; 0 for what the backend does not send (BB-306). */
export function pageInfoOf(doc: Document): { pages: number; width: number; height: number } {
  return { pages: num(doc.page_count), width: num(doc.image_width_px), height: num(doc.image_height_px) }
}
