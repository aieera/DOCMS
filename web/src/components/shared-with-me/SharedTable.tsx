import { Fragment, useMemo, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { CellContext, ColumnDef } from '@tanstack/react-table'
import { Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { BdiSentence } from '@/components/shared/BdiSentence'
import { stretchedTarget } from '@/components/ui/CardGrid'
import { DataTable } from '@/components/ui/DataTable'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { Badge } from '@/components/ui/shadcn/badge'
import { cn } from '@/lib/cn'
import { formatDate, formatDateTime, formatFileSize } from '@/lib/formatters'
import type { SharedAccess, SharedItem } from '@/lib/sharedItems'

// The access labels, written out as literal keys so a key scan finds every one.
const ACCESS_LABEL: Record<SharedAccess, string> = {
  view: 'shared.access_view',
  share: 'shared.access_share',
  edit: 'shared.access_edit',
  delete: 'shared.access_delete',
  admin: 'shared.access_admin',
}

const Dash = () => <span className="text-muted-foreground">—</span>

// The cells live at module level on purpose: DataTable treats a column's `cell` function as
// a component, so one created on every render would be a new component type each time and
// React would remount every cell (dropping focus on a row link). They read nothing but
// their own row, so nothing needs to reach them from the page.

/** "in Legal · 12.0 KB" or "Folder in Legal", then "Via group" for a group share. */
function Meta({ item }: { item: SharedItem }) {
  const { t } = useTranslation('common')
  const parts: ReactNode[] = []
  if (item.workspaceName) {
    parts.push(
      <BdiSentence
        key="where"
        i18nKey={item.kind === 'folder' ? 'shared.folder_in' : 'shared.in_workspace'}
        name="name"
        value={item.workspaceName}
      />,
    )
  }
  if (item.kind === 'document' && item.sizeBytes !== undefined) {
    parts.push(<span key="size">{formatFileSize(item.sizeBytes)}</span>)
  }
  if (item.via === 'group') {
    // Above the row's link cover (z-[1]) so its tooltip can be reached; it carries no action.
    parts.push(
      <span key="via" title={t('shared.via_group_tooltip')} className="relative z-[1] inline-flex items-center gap-1">
        <Users aria-hidden="true" className="h-3 w-3 shrink-0" />
        {t('shared.via_group')}
      </span>,
    )
  }
  if (parts.length === 0) return null
  return (
    <div className="truncate text-xs leading-4 text-muted-foreground">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden="true"> · </span>}
          {part}
        </Fragment>
      ))}
    </div>
  )
}

function NameCell({ row }: CellContext<SharedItem, unknown>) {
  const item = row.original
  // The link's `::after` covers the row (the `<tr>` is `relative`); a row is square.
  const className = cn(stretchedTarget, '[--card-radius:0px]')
  return (
    // w-0 min-w-full: a table cell is as wide as its widest unbroken content, so a long name
    // would push the other columns out of the card. A zero-width box that stretches to the
    // cell adds nothing to that measure, and `truncate` then has a width to cut at.
    <div className="flex w-0 min-w-full items-center gap-3">
      <FileTypeTile kind={item.kind === 'folder' ? 'folder' : undefined} mime={item.mime} size={32} />
      <div className="min-w-0">
        <div dir="auto" className="truncate text-sm font-medium leading-5">
          {item.kind === 'folder' ? (
            <Link
              to="/workspaces/$workspaceId"
              params={{ workspaceId: item.workspaceId }}
              search={{ folder: item.id }}
              className={className}
            >
              {item.name}
            </Link>
          ) : (
            <Link
              to="/workspaces/$workspaceId/documents/$documentId"
              params={{ workspaceId: item.workspaceId, documentId: item.id }}
              className={className}
            >
              {item.name}
            </Link>
          )}
        </div>
        <Meta item={item} />
      </div>
    </div>
  )
}

function SharedByCell({ row }: CellContext<SharedItem, unknown>) {
  const { sharedByName } = row.original
  if (!sharedByName) return <Dash />
  return (
    <div className="flex w-0 min-w-full items-center gap-2">
      <Avatar name={sharedByName} size={24} />
      <span dir="auto" className="truncate text-sm">
        {sharedByName}
      </span>
    </div>
  )
}

function AccessCell({ row }: CellContext<SharedItem, unknown>) {
  const { t } = useTranslation('common')
  const { access } = row.original
  if (!access) return <Dash />
  return <Badge variant="outline">{t(ACCESS_LABEL[access])}</Badge>
}

function DateCell({ row }: CellContext<SharedItem, unknown>) {
  const { sharedAt } = row.original
  return (
    <bdi className="whitespace-nowrap text-muted-foreground" title={formatDateTime(sharedAt)}>
      {formatDate(sharedAt)}
    </bdi>
  )
}

/**
 * Everything shared with the viewer as one flat table, in the order given (the hook sorts
 * newest first): Name (the link, with where it lives and its size), Shared by, Your access
 * and Shared. A folder shows a dash for the sharer and the level, since a folder share
 * carries neither. Rows are `shared-doc-<id>` and `shared-folder-<id>` inside the frame
 * `shared-with-me-list`.
 */
export function SharedTable({
  items,
  isLoading,
  emptyState,
}: {
  items: SharedItem[]
  /** Five skeleton rows in place of the rows. */
  isLoading: boolean
  /** Shown in place of the rows when there are none (the "no match" block). */
  emptyState: ReactNode
}) {
  const { t } = useTranslation('common')

  const columns = useMemo<ColumnDef<SharedItem, unknown>[]>(
    () => [
      { id: 'name', header: t('shared.col_name'), enableSorting: false, cell: NameCell },
      { id: 'by', header: t('shared.col_by'), enableSorting: false, meta: { width: '190px' }, cell: SharedByCell },
      { id: 'access', header: t('shared.col_access'), enableSorting: false, meta: { width: '130px' }, cell: AccessCell },
      { id: 'date', header: t('shared.col_date'), enableSorting: false, meta: { width: '120px' }, cell: DateCell },
    ],
    [t],
  )

  return (
    <DataTable
      columns={columns}
      data={items}
      aria-label={t('shared.title')}
      density="comfortable"
      minWidth={720}
      getRowId={(item) => item.key}
      getRowTestId={(item) => (item.kind === 'folder' ? `shared-folder-${item.id}` : `shared-doc-${item.id}`)}
      isLoading={isLoading}
      emptyState={emptyState}
      data-testid="shared-with-me-list"
    />
  )
}
