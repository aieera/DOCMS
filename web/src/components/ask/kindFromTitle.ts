import type { FileKind } from '@/components/ui/FileIcon'

const EXTENSIONS: ReadonlyArray<readonly [FileKind, readonly string[]]> = [
  ['pdf', ['pdf']],
  ['word', ['doc', 'docx', 'docm', 'odt', 'rtf']],
  ['sheet', ['xls', 'xlsx', 'xlsm', 'csv', 'ods']],
  ['slides', ['ppt', 'pptx', 'pptm', 'odp', 'key']],
  ['image', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg']],
  ['text', ['txt', 'md']],
  ['video', ['mp4', 'mov', 'webm', 'avi', 'mkv']],
]

// A Map, not an object: "a.constructor" must not find Object.prototype.constructor.
const KIND_BY_EXTENSION = new Map(EXTENSIONS.flatMap(([kind, exts]) => exts.map((ext) => [ext, kind] as const)))

/**
 * The kind a cited document is drawn as, from the extension in its title: a citation carries no MIME
 * type, so `fileKindOf` cannot be used. No extension, or an unknown one, is 'other'.
 */
export function kindFromTitle(title: string): FileKind {
  const dot = title.lastIndexOf('.')
  if (dot === -1) return 'other'
  return KIND_BY_EXTENSION.get(title.slice(dot + 1).trim().toLowerCase()) ?? 'other'
}
