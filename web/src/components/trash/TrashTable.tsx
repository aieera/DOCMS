import { createContext, useContext, useId, useMemo, type ReactNode } from 'react'
import type { CellContext, ColumnDef } from '@tanstack/react-table'
import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { LifecycleBadge } from '@/components/documents/LifecycleBadge'
import { TrashLocation } from '@/components/trash/TrashLocation'
import { TrashRowActions, type TrashRowHandlers } from '@/components/trash/TrashRowActions'
import { DataTable } from '@/components/ui/DataTable'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Avatar } from '@/components/ui/shadcn/avatar'
import { Button } from '@/components/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import type { TrashLocation as Location } from '@/hooks/useTrash'
import { formatDate, formatDateTime, formatFileSize } from '@/lib/formatters'
import type { TrashRow } from '@/lib/trashRows'
import { useAuthStore } from '@/store/authStore'

// The table is rendered by DataTable, which treats a column's `cell` function as a
// component: a cell function created on every render is a NEW component type every
// time, so React would unmount and remount every cell on each page render (dropping
// focus, closing an open kebab). So the cells below live at module level, and
// whatever changes from render to render (the location resolver, the handlers, the
// busy rows) reaches them through this context, which re-renders them in place.
interface TrashTableContextValue {
  canManage: boolean
  busyKeys: ReadonlySet<string>
  handlers: TrashRowHandlers
  locationOf: (row: TrashRow) => Location
  viewerId?: string
  viewerName?: string
}

const TrashTableContext = createContext<TrashTableContextValue | null>(null)

function useTrashTable(): TrashTableContextValue {
  const ctx = useContext(TrashTableContext)
  if (!ctx) throw new Error('Trash table cells render inside <TrashTable>')
  return ctx
}

// U+E000, a private-use code point: marks where the location goes in the translated line, so
// the sentence ("From {{location}} · {{size}}") is translated whole and split there.
const MARK = '\uE000'

/** "From Legal › Contracts · 2.0 KB": where Restore puts it back, then what it is. */
function TrashMeta({ row }: { row: TrashRow }) {
  const { t } = useTranslation('common')
  const { locationOf } = useTrashTable()

  let line: string
  if (row.kind === 'folder') {
    const documents = row.cohortDocs ?? 0
    line =
      documents > 0
        ? t('trash.meta_folder', { location: MARK, documents: t('workspaces.doc_count', { count: documents }) })
        : t('trash.meta_folder_empty', { location: MARK })
  } else {
    line = t('trash.meta', { location: MARK, size: formatFileSize(row.sizeBytes) })
  }

  const [head, ...tail] = line.split(MARK)
  return (
    <>
      {head}
      {tail.length > 0 && (
        <>
          <TrashLocation bare workspaceId={row.workspaceId} location={locationOf(row)} />
          {tail.join(MARK)}
        </>
      )}
    </>
  )
}

function NameCell({ row: tableRow }: CellContext<TrashRow, unknown>) {
  const row = tableRow.original
  const { t } = useTranslation('common')
  const hintId = useId()
  const hint = t('trash.cleared_hint')

  return (
    // w-0 min-w-full: a table cell is as wide as its widest unbroken content, so a long name
    // would push the actions column out of the card. A zero-width box that stretches to the
    // cell (min-width 100%) adds nothing to that measure, and `truncate` then has a width to cut at.
    <div className="flex w-0 min-w-full items-center gap-3">
      <FileTypeTile kind={row.kind === 'folder' ? 'folder' : undefined} mime={row.mime} size={32} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {/* Plain text: the row is not a link to anything (the workspace in the line below is). */}
          <span dir="auto" title={row.name} className="truncate text-sm font-medium leading-5">
            {row.name}
          </span>
          {row.isPrivate && (
            <span role="img" aria-label={t('trash.private')} className="inline-flex shrink-0 text-muted-foreground">
              <Lock aria-hidden="true" className="h-3 w-3" />
            </span>
          )}
          {/* The deleter removed it from their own trash and believes it gone. It is still
              recoverable: only a delete for good destroys anything. A real tooltip on a focusable
              wrapper, so the hint reaches a keyboard user too (a `title` shows on mouse hover only);
              the hidden span below is what a screen reader reads on the badge. */}
          {row.userCleared && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="inline-flex shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
                  >
                    <StatusBadge
                      tone="muted"
                      size="sm"
                      aria-describedby={hintId}
                      data-testid="trash-cleared-badge"
                    >
                      {t('trash.cleared_badge')}
                    </StatusBadge>
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">{hint}</TooltipContent>
              </Tooltip>
              {/* Hidden, not sr-only: it describes the badge on demand and must not be read as row text. */}
              <span id={hintId} hidden>
                {hint}
              </span>
            </>
          )}
          {row.legalHold && <LifecycleBadge state="legal_hold" size="sm" className="shrink-0" />}
        </div>
        {/* `truncate` clips at the padding edge, and the workspace link's focus halo reaches 4px
            past the link's box, which in an Arabic font is taller than the 16px line. 6px of
            vertical padding gives the halo room, the negative margin takes the same space back
            so the line sits exactly where it did, and pointer-events-none keeps that padding from
            catching the pointer meant for the name above it (the link opts back in). */}
        <div className="pointer-events-none -my-1.5 truncate py-1.5 text-xs leading-4 text-muted-foreground">
          <TrashMeta row={row} />
        </div>
      </div>
    </div>
  )
}

function DeletedByCell({ row: tableRow }: CellContext<TrashRow, unknown>) {
  const row = tableRow.original
  const { viewerId, viewerName } = useTrashTable()
  // A document names its deleter. A folder listing carries an id only (BB-209), so the
  // one name that can be told is the viewer's own.
  const name = row.kind === 'folder' ? (row.deletedById && row.deletedById === viewerId ? viewerName : undefined) : row.deletedBy
  if (!name) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex w-0 min-w-full items-center gap-2">
      <Avatar name={name} size={24} />
      <span dir="auto" className="truncate text-sm">
        {name}
      </span>
    </div>
  )
}

function DeletedCell({ row: tableRow }: CellContext<TrashRow, unknown>) {
  const { deletedAt } = tableRow.original
  return (
    <bdi className="whitespace-nowrap text-muted-foreground" title={deletedAt ? formatDateTime(deletedAt) : undefined}>
      {formatDate(deletedAt)}
    </bdi>
  )
}

function ActionsCell({ row: tableRow }: CellContext<TrashRow, unknown>) {
  const { canManage, busyKeys, handlers } = useTrashTable()
  const row = tableRow.original
  return <TrashRowActions row={row} canManage={canManage} busy={busyKeys.has(row.key)} handlers={handlers} />
}

// The actions column has no visible header, but the table needs one for assistive tech.
// DataTable's own `headerSrOnly` paints an `sr-only` span, which is absolutely positioned
// against an ancestor OUTSIDE the table's scroller: in the last column of a table wider than
// its card (390px) it sticks out past the page edge and makes the whole page scroll sideways.
// Containing it in a positioned, clipped box keeps the scrolling inside the card.
function ActionsHeader() {
  const { t } = useTranslation('common')
  return (
    <span className="relative block h-0 overflow-hidden">
      <span className="sr-only">{t('table.actions')}</span>
    </span>
  )
}

const NO_KEYS: ReadonlySet<string> = new Set()

function testIdOf(row: TrashRow, canManage: boolean): string {
  if (row.kind === 'folder') return `trash-folder-row-${row.id}`
  return canManage ? `trash-row-${row.id}` : `my-trash-row-${row.id}`
}

interface TrashTableProps {
  rows: TrashRow[]
  /** Owners and admins: they delete for good. Everyone else only removes from their own trash. */
  canManage: boolean
  /** `TrashRow.key`s. */
  selected: ReadonlySet<string>
  onSelectedChange: (next: Set<string>) => void
  handlers: TrashRowHandlers
  hasNextPage: boolean
  loadingMore: boolean
  onLoadMore: () => void
  /** Shown in place of the rows when there are none (the "no match" line). */
  emptyState: ReactNode
  isLoading: boolean
  /** Where Restore puts a row back; the page resolves it once for the table and the restore toast. */
  locationOf: (row: TrashRow) => Location
  /** `TrashRow.key`s with a call running: only those rows' buttons wait (spec 7.7). */
  busyKeys?: ReadonlySet<string>
}

/**
 * One selectable table of everything the viewer can restore: Name (with its meta
 * line, markers and the workspace link), Deleted by, Deleted and the row actions.
 * Rows are keyed by `TrashRow.key`, so a document and a folder never collide in a
 * selection. Shift-click ranges are not offered: the shift key is ignored.
 */
export function TrashTable({
  rows,
  canManage,
  selected,
  onSelectedChange,
  handlers,
  hasNextPage,
  loadingMore,
  onLoadMore,
  emptyState,
  isLoading,
  locationOf,
  busyKeys = NO_KEYS,
}: TrashTableProps) {
  const { t } = useTranslation('common')
  const me = useAuthStore((s) => s.user)

  const columns = useMemo<ColumnDef<TrashRow, unknown>[]>(
    () => [
      { id: 'name', header: t('trash.col_name'), enableSorting: false, cell: NameCell },
      { id: 'deleted_by', header: t('trash.col_deleted_by'), enableSorting: false, meta: { width: '170px' }, cell: DeletedByCell },
      { id: 'deleted', header: t('trash.col_deleted'), enableSorting: false, meta: { width: '120px' }, cell: DeletedCell },
      {
        id: 'actions',
        header: ActionsHeader,
        enableSorting: false,
        meta: { width: canManage ? '176px' : '140px', align: 'end' },
        cell: ActionsCell,
      },
    ],
    [t, canManage],
  )

  const viewerId = me?.id
  const viewerName = me?.display_name || me?.email
  const context = useMemo<TrashTableContextValue>(
    () => ({ canManage, busyKeys, handlers, locationOf, viewerId, viewerName }),
    [canManage, busyKeys, handlers, locationOf, viewerId, viewerName],
  )

  return (
    <TrashTableContext.Provider value={context}>
      <DataTable
        columns={columns}
        data={rows}
        aria-label={t('trash.title')}
        density="comfortable"
        // Name keeps its 240px minimum: 44 + 240 + 170 + 120 + the actions column
        // (176 for an administrator's wider cell, 140 for a member's).
        minWidth={canManage ? 750 : 720}
        getRowId={(row) => row.key}
        getRowTestId={(row) => testIdOf(row, canManage)}
        selection={{
          selected,
          rowLabel: (row) => row.name,
          // Whole-set updates only: ranges are not offered here, so the shift key is ignored.
          onChange: (next) => onSelectedChange(next),
        }}
        isLoading={isLoading}
        emptyState={emptyState}
        footer={
          hasNextPage ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={onLoadMore}
                data-testid="trash-load-more"
              >
                {loadingMore ? t('loading') : t('trash.load_more')}
              </Button>
            </div>
          ) : undefined
        }
        data-testid="trash-table"
      />
    </TrashTableContext.Provider>
  )
}
