import { useTranslation } from 'react-i18next'

import { DescriptionField } from '@/components/documents/DescriptionField'
import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { TagEditor } from '@/components/documents/TagEditor'
import { isOnHold, num, toFileItem, wormUntilOf } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { fileKindLabel, pageInfoOf } from '@/components/explorer/pane/paneFormat'
import { TagSuggestionsPanel } from '@/components/intelligence/TagSuggestionsPanel'
import { WormBadge } from '@/components/records/WormBadge'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { isolateLtr } from '@/lib/bidi'
import { can } from '@/lib/capabilities'
import { formatDate, formatFileSize, formatNumber } from '@/lib/formatters'
import type { Document } from '@/types/api'

// The pane's Details tab (spec §4.4): the description, the one tag suggestion waiting, the tags and
// the properties. A document under legal hold shows all of it and edits none of it: the service
// refuses description and tag edits there, and the suggestion review has no hold check of its own,
// so the UI is the guard.

/** The path the open folder has: the workspace, the folders above it, then the folder itself. */
function useLocationSegments(): string[] {
  const { t } = useTranslation('common')
  const { data, search } = useExplorer()
  const segments = [data.workspace?.name || t('explorer.files')]
  if (search.folder === undefined && data.folder === undefined) return segments
  // The ancestors are still being found: a placeholder rather than a path that skips folders.
  if (data.isAncestorsLoading) segments.push('…')
  else segments.push(...data.ancestors.map((a) => a.name))
  if (data.folder?.name) segments.push(data.folder.name)
  return segments
}

export function FileDetailsTab({ doc }: { doc: Document }) {
  const { t } = useTranslation('common')
  const segments = useLocationSegments()
  const item = toFileItem(doc)
  const held = isOnHold(item)
  const wormUntil = wormUntilOf(item)
  const { pages, width, height } = pageInfoOf(doc)
  const pageInfo = can('files.pageInfo')

  const properties: Array<PropertyItem | false> = [
    { id: 'lifecycle', label: t('explorer.prop.lifecycle'), value: <LifecycleBadge state={doc.lifecycle_state} /> },
    wormUntil !== null && { id: 'worm', label: t('explorer.prop.worm'), value: <WormBadge until={wormUntil} /> },
    {
      id: 'uploaded_by',
      label: t('explorer.prop.uploaded_by'),
      value: doc.created_by_name ? (
        <span className="flex items-center gap-2">
          <Avatar name={doc.created_by_name} size={22} />
          <bdi className="min-w-0">{doc.created_by_name}</bdi>
        </span>
      ) : (
        '—'
      ),
    },
    { id: 'type', label: t('explorer.prop.type'), value: fileKindLabel(doc, t) },
    { id: 'size', label: t('explorer.prop.size'), value: formatFileSize(item.size) },
    // Page count and image size: only where the backend sends them (BB-306).
    pageInfo && pages > 0 && { id: 'pages', label: t('explorer.prop.pages'), value: formatNumber(pages) },
    pageInfo &&
      width > 0 &&
      height > 0 && {
        id: 'dimensions',
        label: t('explorer.prop.dimensions'),
        value: t('explorer.prop.dimensions_value', { size: isolateLtr(t('explorer.pane.dimensions', { w: formatNumber(width), h: formatNumber(height) })) }),
      },
    {
      id: 'location',
      label: t('explorer.prop.location'),
      value: segments.map((name, i) => (
        <span key={i}>
          {i > 0 && ' › '}
          <bdi>{name}</bdi>
        </span>
      )),
    },
    { id: 'version', label: t('explorer.prop.version'), value: t('explorer.prop.version_value', { n: formatNumber(num(doc.version_count)) }), ltr: true },
    { id: 'uploaded', label: t('explorer.prop.uploaded'), value: formatDate(doc.created_at) },
    { id: 'modified', label: t('explorer.prop.modified'), value: formatDate(doc.updated_at ?? doc.created_at) },
  ]

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* The suggestion waiting for an answer comes first: under the description its Accept and Dismiss
          fell below the first screen of the pane at 900px (the status bar clipped them), and three rows
          of description only lifted them to the fold, so the order changes (the canvas has it after the
          description, WorkspaceFiles artboard). With no suggestion pending the tab is the canvas's. */}
      <TagSuggestionsPanel documentId={doc.id} variant="callout" readOnly={held} />
      {/* Not keyed by the document: an unsent draft survives a switch of the pane to another file
          (the field keeps each draft with the document it was typed for). */}
      <DescriptionField
        doc={doc}
        id="file-desc"
        rows={4}
        placeholder={t('explorer.pane.description_placeholder')}
        readOnly={held}
      />
      <TagEditor documentId={doc.id} tags={doc.tags} size="sm" readOnly={held} />
      <PropertyList heading={t('explorer.pane.properties')} items={properties.filter((p): p is PropertyItem => p !== false)} />
    </div>
  )
}
