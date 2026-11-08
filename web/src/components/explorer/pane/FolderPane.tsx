import { useQuery } from '@tanstack/react-query'
import { Folder as FolderIcon } from 'lucide-react'
import { Fragment, useId } from 'react'
import { useTranslation } from 'react-i18next'

import { getAuditLog } from '@/api/admin'
import { num, toFolderItem } from '@/components/explorer/explorerItem'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { PropertyList, type PropertyItem } from '@/components/ui/PropertyList'
import { Button } from '@/components/ui/shadcn/button'
import { Switch } from '@/components/ui/shadcn/switch'
import { Skeleton } from '@/components/ui/Skeleton'
import { useSetFolderVisibility } from '@/hooks/useFolders'
import { Capable, can } from '@/lib/capabilities'
import { humanizeEventSummary } from '@/lib/eventSummary'
import { formatDate, formatFileSize, formatRelativeTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { Folder } from '@/types/api'

// The details pane for a folder (spec §4.4): the one folder that is selected, or, with nothing
// selected, the folder that is open (`isCwd`; `folder` is `null` at the workspace root, which has no
// folder row of its own to show). It is the content of the pane only: `ExplorerPane` wraps it in the
// `InspectorPane` (the `Details` landmark).

export function FolderPane({ folder, isCwd }: { folder: Folder | null; isCwd: boolean }) {
  const { t } = useTranslation('common')
  const { data, manage, openItem } = useExplorer()
  // BB-303: folder sizes and the server's descendant counts.
  const sizes = can('files.folderSize')

  const name = folder ? folder.name : (data.workspace?.name ?? '')
  const itemCount = folder ? toFolderItem(folder).itemCount : data.totalCount
  // The workspace's own total (BB-302) for the root view. Not sent yet, so no size is known.
  const sizeBytes = folder ? folder.total_size_bytes : (data.workspace?.total_size_bytes ?? data.rootFolder?.total_size_bytes)
  // Only a size above zero is a size to state: a zero is a folder with nothing in it, or a total the
  // server did not work out, and "6 items · 0 B" for a folder of four files contradicts itself (the
  // status bar leaves a zero out too). The count stands alone then. The wire sends int64 as a string.
  const hasSize = sizeBytes !== undefined && sizeBytes !== null && num(sizeBytes) > 0
  const modified = folder ? (folder.updated_at ?? folder.created_at) : (data.rootFolder?.updated_at ?? data.workspace?.updated_at)

  // What the folder holds. The root view has no folder of its own: the designated root folder holds
  // its files, and the folders it shows are the ones the list drew. With the server's totals the row
  // counts everything below the folder, not just its children.
  const source = folder ?? data.rootFolder
  const directFolders = folder ? num(folder.child_folder_count ?? folder.children_count) : data.folders.length
  const files = sizes ? num(source?.descendant_document_count ?? source?.document_count) : num(source?.document_count)
  const folders = sizes ? num(source?.descendant_folder_count ?? directFolders) : directFolders
  const contains = t('explorer.pane.contains', {
    files: t('explorer.pane.contains_files', { count: files }),
    folders: t('explorer.pane.contains_folders', { count: folders }),
  })

  // Where the folder sits: the workspace, then each folder above it. The open folder is above a
  // folder that is selected inside it, and not above itself. While the chain is still being found
  // there is no path to show: a short one would be wrong.
  const above = [data.workspace?.name, ...data.ancestors.map((a) => a.name), ...(!isCwd && data.folder ? [data.folder.name] : [])].filter(
    (s): s is string => !!s,
  )
  const location =
    folder === null ? (
      t('explorer.prop.location_root')
    ) : data.isAncestorsLoading || above.length === 0 ? (
      '—'
    ) : (
      above.map((segment, i) => (
        <Fragment key={i}>
          {i > 0 && ' › '}
          <bdi>{segment}</bdi>
        </Fragment>
      ))
    )

  const properties: PropertyItem[] = [
    { id: 'location', label: t('explorer.prop.location'), value: location },
    { id: 'contains', label: t('explorer.prop.contains'), value: contains },
    ...(sizes && hasSize ? [{ id: 'size', label: t('explorer.prop.size'), value: formatFileSize(sizeBytes) }] : []),
    { id: 'modified', label: t('explorer.prop.modified'), value: formatDate(modified) },
  ]

  return (
    <div className="flex flex-col gap-4 p-4" data-testid="folder-pane">
      <div aria-hidden="true" className="flex h-[140px] items-center justify-center rounded-[10px] bg-muted">
        <FolderIcon className="h-12 w-12 text-foreground" strokeWidth={1.5} style={{ fill: 'color-mix(in oklab, currentColor 10%, transparent)' }} />
      </div>

      <div>
        <h2 dir="auto" className="text-base font-semibold leading-[22px] [overflow-wrap:anywhere]">
          {name}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('explorer.status.items', { count: itemCount })}
          <Capable cap="files.folderSize">{hasSize && ` · ${formatFileSize(sizeBytes)}`}</Capable>
        </p>
      </div>

      {folder && !isCwd && (
        <Button className="h-8 px-3" onClick={() => openItem(toFolderItem(folder))}>
          {t('browse.open_folder')}
        </Button>
      )}

      <PropertyList items={properties} data-testid="folder-properties" />

      {manage && folder && <VisibilityToggle key={folder.id} folder={folder} />}
      {manage && folder && <FolderActivity folderId={folder.id} />}

      {isCwd && (
        <p className="rounded-[10px] border border-dashed p-3 text-xs text-muted-foreground">{t('explorer.pane.hint')}</p>
      )}
    </div>
  )
}

/** "Shared with workspace": on unless the folder is private (a folder with no visibility is shared). */
function VisibilityToggle({ folder }: { folder: Folder }) {
  const { t } = useTranslation('common')
  const id = useId()
  // The confirmation is the hook's, not a `mutate` callback: it still comes if the pane is replaced
  // (another selection) before the server answers. A failure is the hook's own toast (the server's reason).
  const setVisibility = useSetFolderVisibility({
    onChanged: (visibility) => notify.success(t(visibility === 'shared' ? 'explorer.pane.visibility_shared' : 'explorer.pane.visibility_private')),
  })
  const shared = folder.visibility !== 'private'
  // `aria-disabled`, not `disabled`: a disabled switch would drop focus the moment it was pressed.
  const pending = setVisibility.isPending

  // The switch follows the folder the server holds: it turns once the change has been saved and the folder reloaded.
  const change = (next: boolean) => {
    if (pending) return
    setVisibility.mutate({ folderId: folder.id, visibility: next ? 'shared' : 'private' })
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm font-medium">
        {t('browse.shared_with_workspace')}
      </label>
      <Switch id={id} checked={shared} aria-disabled={pending} className="aria-disabled:opacity-50" onCheckedChange={change} />
    </div>
  )
}

type AuditEvent = { id: string; action: string; actor_name?: string; created_at: string }

/**
 * What an audit event says in words. The audit service stores the event's type, an event-bus topic
 * ("dms.folder.visibility_changed.v1"), which `humanizeEventSummary` turns into the catalogue's
 * sentence. An older emitter's type comes without the `dms.` or the `.v1`, and may be one word
 * ("folder_created"); each is read as the same topic. Anything else (a sentence) is left as it is.
 */
function eventLabel(action: string): string {
  const slug = /^(?:dms\.)?([a-z0-9_]+(?:\.[a-z0-9_]+)*?)(?:\.v\d+)?$/.exec(action)
  return humanizeEventSummary(slug ? `dms.${slug[1]}.v1` : action)
}

/**
 * The folder's last five audit events. Only owners and admins read them (the audit service refuses
 * everyone else), so the caller mounts this for them alone and no one else makes the request. A
 * failed read shows nothing, rather than an error in the middle of a details pane.
 */
function FolderActivity({ folderId }: { folderId: string }) {
  const { t } = useTranslation('common')
  const query = useQuery({
    queryKey: ['folder-activity', folderId],
    // A read that fails drops the section below, so the client does not also toast it.
    queryFn: () => getAuditLog({ resource_type: 'folder', resource_id: folderId, page_size: '5' }, { suppressErrorToast: true }),
  })
  if (query.isError) return null
  const events = ((query.data?.events ?? []) as AuditEvent[]).slice(0, 5)

  return (
    <div className="flex flex-col gap-2" data-testid="folder-activity">
      <h3 className="text-sm font-medium">{t('browse.recent_activity')}</h3>
      {query.isLoading ? (
        <div aria-hidden="true" className="flex flex-col gap-2.5">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-3.5" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('browse.no_recent_activity')}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {events.map((e) => (
            <li key={e.id} dir="auto" className="text-xs leading-snug">
              <span>{eventLabel(e.action)}</span>
              <span className="text-muted-foreground">
                {' — '}
                {e.actor_name ? <bdi>{e.actor_name}</bdi> : null}
                {e.actor_name ? ', ' : ''}
                {formatRelativeTime(e.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
