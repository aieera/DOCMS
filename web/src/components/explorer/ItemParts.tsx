import { Lock, Sparkles } from 'lucide-react'
import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import { num, wormUntilOf, type ExplorerItem } from '@/components/explorer/explorerItem'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { Capable } from '@/lib/capabilities'
import { wormDay } from '@/lib/worm'

// What a row of Details and a tile of Tiles draw the same way, so the two cannot drift apart.

/**
 * The type tile of an item: the folder glyph for a folder, else the file kind from its MIME type
 * and document type.
 */
export function ItemTypeTile({ item, size }: { item: ExplorerItem; size: ComponentProps<typeof FileTypeTile>['size'] }) {
  return item.kind === 'folder' ? (
    <FileTypeTile kind="folder" size={size} />
  ) : (
    <FileTypeTile mime={item.doc.mime_type} docType={item.doc.doc_type} size={size} />
  )
}

/**
 * The "AI tag suggestion waiting" mark (BB-305), after an item's name: a sparkle for the eye and
 * the words for a screen reader. It is drawn for a file with a pending suggestion, and only where
 * the backend sends the count (`files.rowSuggestionFlag`).
 */
export function SuggestionFlag({ item }: { item: ExplorerItem }) {
  const { t } = useTranslation('common')
  const suggestions = item.kind === 'file' ? num(item.doc.pending_tag_suggestion_count) : 0
  return (
    <Capable cap="files.rowSuggestionFlag">
      {suggestions > 0 && (
        <span className="inline-flex shrink-0 text-primary">
          <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="sr-only">{t('explorer.ai_pending')}</span>
        </span>
      )}
    </Capable>
  )
}

/**
 * The mark of a WORM-locked file, after its name: a lock for the eye, the day in its tooltip and in
 * the words for a screen reader. A list has no room for the whole badge, which the pane and the
 * viewer show.
 */
export function WormFlag({ item }: { item: ExplorerItem }) {
  const { t } = useTranslation('common')
  const until = wormUntilOf(item)
  if (!until) return null
  const label = t('explorer.worm_flag', { date: wormDay(until) })
  return (
    <span className="inline-flex shrink-0 text-muted-foreground" title={label}>
      <Lock aria-hidden="true" className="h-3.5 w-3.5" />
      <span className="sr-only">{label}</span>
    </span>
  )
}
