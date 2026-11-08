import { useTranslation } from 'react-i18next'

import type { TrashLocation as Location } from '@/hooks/useTrash'
import { formatDate, formatDateTime } from '@/lib/formatters'

// A timestamp the index actually filled. The indexer can hand back Go's zero time (0001-01-01)
// for a field it never populated, which would print as a nonsense date.
function realDate(value?: string): string | undefined {
  if (!value) return undefined
  const ms = Date.parse(value)
  return Number.isNaN(ms) || new Date(ms).getUTCFullYear() < 1990 ? undefined : value
}

interface SearchHitMetaProps {
  /** Where the document lives, as far as the workspaces and folders caches can name it. */
  location: Location
  /** The index stamps `updated_at` on every new version, so it is the modified time. */
  updatedAt?: string
  /** Used only when the index has no usable `updated_at`. */
  createdAt?: string
}

/**
 * The secondary line of a search result: "Contracts › Vendor A · Modified 20 Oct 2026". Two
 * documents with the same title look identical without it (QA 2026-11-04 #13). Only the
 * immediate folder is named, never a path: the folder record carries no ancestors, and its `path`
 * is a lossy slug that would be a fabrication if printed as one (see `useTrashLocations`).
 */
export function SearchHitMeta({ location, updatedAt, createdAt }: SearchHitMetaProps) {
  const { t } = useTranslation('common')
  const { workspaceName, folderName } = location
  const when = realDate(updatedAt) ?? realDate(createdAt)
  if (!workspaceName && !when) return null

  return (
    <p className="mt-0.5 truncate text-xs text-muted-foreground" data-testid="search-hit-meta">
      {workspaceName && (
        // The names are user text: <bdi> keeps one in the other script from reordering the line.
        <bdi>
          {workspaceName}
          {folderName && (
            <>
              {' '}
              {/* U+203A is a mirrored character: the browser already draws it reversed in an RTL line. */}
              <span aria-hidden="true">›</span> {folderName}
            </>
          )}
        </bdi>
      )}
      {workspaceName && when && ' · '}
      {when && <span title={formatDateTime(when)}>{t('search_hit.modified', { date: formatDate(when) })}</span>}
    </p>
  )
}
