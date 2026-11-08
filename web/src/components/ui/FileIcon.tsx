import {
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  NotebookPen,
  Presentation,
  StickyNote,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/cn'

export type FileKind =
  | 'folder'
  | 'pdf'
  | 'image'
  | 'text'
  | 'word'
  | 'sheet'
  | 'slides'
  | 'video'
  | 'note'
  | 'wiki'
  | 'workspace'
  | 'other'

// docType names that are not files at all; they win over any mime.
const DOC_TYPE_KINDS: Record<string, FileKind> = {
  note: 'note',
  wiki: 'wiki',
  folder: 'folder',
  workspace: 'workspace',
}

/**
 * The kind a document is drawn as. `mime` is empty/null for a document whose
 * first version has not finished uploading (the documents row keeps
 * mime_type NULL until SetCurrentVersion fires), so every input is optional
 * and the answer is 'other' rather than a crash.
 */
export function fileKindOf(mime?: string | null, docType?: string | null): FileKind {
  const byDocType = docType ? DOC_TYPE_KINDS[docType] : undefined
  if (byDocType) return byDocType

  // "text/csv; charset=utf-8" and "IMAGE/PNG" are the same types as their bare forms.
  const m = (mime ?? '').split(';')[0].trim().toLowerCase()
  if (m === '') return 'other'
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('video/')) return 'video'
  // The `vnd.ms-*` families are prefixes, not exact types, so the macro-enabled
  // forms (xlsm, pptm, docm: `application/vnd.ms-excel.sheet.macroEnabled.12`
  // and the like) land with their plain Office kind rather than in `other`.
  if (
    m === 'text/csv' ||
    m.includes('spreadsheetml') ||
    m.startsWith('application/vnd.ms-excel') ||
    m.includes('opendocument.spreadsheet')
  ) {
    return 'sheet'
  }
  if (
    m.includes('wordprocessingml') ||
    m === 'application/msword' ||
    m.startsWith('application/vnd.ms-word') ||
    m.includes('opendocument.text')
  ) {
    return 'word'
  }
  if (
    m.includes('presentationml') ||
    m.startsWith('application/vnd.ms-powerpoint') ||
    m.includes('opendocument.presentation')
  ) {
    return 'slides'
  }
  if (m.startsWith('text/')) return 'text'
  return 'other'
}

const KIND_ICONS: Record<FileKind, LucideIcon> = {
  folder: Folder,
  pdf: FileText,
  image: FileImage,
  text: FileText,
  word: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  video: FileVideo,
  note: StickyNote,
  wiki: NotebookPen,
  workspace: FolderOpen,
  other: File,
}

export function fileKindIcon(kind: FileKind): LucideIcon {
  return KIND_ICONS[kind]
}

const KIND_COLORS: Record<FileKind, string> = {
  folder: 'var(--foreground)',
  sheet: 'var(--foreground)',
  workspace: 'var(--foreground)',
  pdf: 'var(--chart-1)',
  slides: 'var(--chart-1)',
  image: 'var(--chart-2)',
  text: 'var(--chart-3)',
  word: 'var(--chart-3)',
  wiki: 'var(--chart-3)',
  video: 'var(--chart-4)',
  note: 'var(--chart-5)',
  other: 'var(--muted-foreground)',
}

/** The CSS colour a kind is drawn in (a token reference, so it follows the theme). */
export function fileKindColor(kind: FileKind): string {
  return KIND_COLORS[kind]
}

// The same colours as Tailwind classes, written out in full so the compiler
// finds them. A class (not an inline style) keeps a caller's `text-*` class
// able to win through `cn`.
const KIND_TEXT_CLASSES: Record<FileKind, string> = {
  folder: 'text-foreground',
  sheet: 'text-foreground',
  workspace: 'text-foreground',
  pdf: 'text-chart-1',
  slides: 'text-chart-1',
  image: 'text-chart-2',
  text: 'text-chart-3',
  word: 'text-chart-3',
  wiki: 'text-chart-3',
  video: 'text-chart-4',
  note: 'text-chart-5',
  other: 'text-muted-foreground',
}

export function FileIcon({
  mime,
  docType,
  className,
}: {
  mime?: string | null
  docType?: string | null
  className?: string
}) {
  const kind = fileKindOf(mime, docType)
  const Icon = KIND_ICONS[kind]
  return <Icon className={cn('h-5 w-5', KIND_TEXT_CLASSES[kind], className)} />
}

type TileSize = 28 | 32 | 40 | 52

// Radius 7 / 8 / 10 / 12 as arbitrary px values: in this project `rounded-xl`
// is 14px and `rounded-lg` is 10px, so the named steps do not line up.
const TILE_CLASSES: Record<TileSize, string> = {
  28: 'h-7 w-7 rounded-[7px]',
  32: 'h-8 w-8 rounded-[8px]',
  40: 'h-10 w-10 rounded-[10px]',
  52: 'h-[52px] w-[52px] rounded-[12px]',
}

const TILE_GLYPH_CLASSES: Record<TileSize, string> = {
  28: 'h-4 w-4',
  32: 'h-4 w-4',
  40: 'h-5 w-5',
  52: 'h-[26px] w-[26px]',
}

/**
 * A file-type glyph on a square tinted with its own colour (12% mix). Purely
 * decorative: the file's name sits beside it, so it is aria-hidden.
 */
export function FileTypeTile({
  kind,
  mime,
  docType,
  size = 32,
  className,
  'data-testid': testId = 'file-type-tile',
}: {
  kind?: FileKind
  mime?: string | null
  docType?: string | null
  size?: TileSize
  className?: string
  'data-testid'?: string
}) {
  const resolved = kind ?? fileKindOf(mime, docType)
  const Icon = KIND_ICONS[resolved]
  const color = KIND_COLORS[resolved]
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn('inline-flex shrink-0 items-center justify-center', TILE_CLASSES[size], className)}
      style={{ backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`, color }}
    >
      <Icon className={TILE_GLYPH_CLASSES[size]} />
    </span>
  )
}
