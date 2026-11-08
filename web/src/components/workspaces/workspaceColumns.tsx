import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { stretchedTarget } from '@/components/ui/CardGrid'
import { FileTypeTile } from '@/components/ui/FileIcon'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Progress } from '@/components/ui/shadcn/progress'
import { WorkspaceAccessBadge } from '@/components/workspaces/WorkspaceAccessBadge'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { formatDate, formatNumber, formatPercent } from '@/lib/formatters'
import type { Workspace } from '@/types/api'

export type WorkspaceColumnsParams = {
  /** Each workspace's rounded share (0-100) of the library, keyed by id. */
  pct: ReadonlyMap<string, number>
  /** The row's "…" menu; a row with no items draws none. */
  menuFor: (ws: Workspace) => KebabItem[]
}

/**
 * The list view's six columns: Workspace, Access, Documents, Members, Created
 * and the actions column. The order comes from the toolbar's Sort control, so
 * no column sorts on its own. The name is the row's link: its `::after` covers
 * the row (`relative` on the `<tr>`), and the access badge (for its tooltip)
 * and the kebab sit above the cover. Pass a stable `menuFor` (useCallback), or
 * the columns are rebuilt on every render.
 */
export function useWorkspaceColumns({ pct, menuFor }: WorkspaceColumnsParams): ColumnDef<Workspace>[] {
  const { t } = useTranslation('common')

  return useMemo<ColumnDef<Workspace>[]>(
    () => [
      {
        id: 'name',
        header: t('workspaces.col_workspace'),
        enableSorting: false,
        cell: ({ row }) => {
          const ws = row.original
          const description = ws.description?.trim()
          return (
            <div className="flex min-w-0 items-center gap-3">
              <FileTypeTile kind="workspace" size={32} />
              <div className="min-w-0">
                <div dir="auto" className="truncate text-sm font-medium leading-5">
                  <Link
                    to="/workspaces/$workspaceId"
                    params={{ workspaceId: ws.id }}
                    // A row is square: the cover takes no card radius.
                    className={cn(stretchedTarget, '[--card-radius:0px]')}
                  >
                    {ws.name}
                  </Link>
                </div>
                {description ? (
                  <div dir="auto" className="truncate text-xs leading-4 text-muted-foreground">
                    {description}
                  </div>
                ) : (
                  <div className="truncate text-xs italic leading-4 text-muted-foreground">
                    {t('workspaces.no_description')}
                  </div>
                )}
              </div>
            </div>
          )
        },
      },
      {
        id: 'access',
        header: t('workspaces.col_access'),
        enableSorting: false,
        meta: { width: '140px' },
        cell: ({ row }) => (
          <WorkspaceAccessBadge
            sharedWithCount={row.original.shared_with_count}
            memberCount={row.original.member_count}
            className="relative z-[1]"
          />
        ),
      },
      {
        id: 'documents',
        header: t('workspaces.col_documents'),
        enableSorting: false,
        meta: { width: '200px' },
        cell: ({ row }) => {
          const share = pct.get(row.original.id) ?? 0
          return (
            <div className="flex items-center gap-2.5">
              <span className="min-w-4 text-sm font-medium tabular-nums">
                {formatNumber(Number(row.original.document_count) || 0)}
              </span>
              {/* The two numbers carry the information; the bar is decoration.
                  pointer-events-none: the root is `relative`, so it would paint
                  over the name link's cover and leave a dead patch in the row. */}
              <Progress
                value={share}
                aria-hidden="true"
                className="pointer-events-none h-1.5 w-24 [&>div]:bg-chart-1"
              />
              <bdi className="text-xs tabular-nums text-muted-foreground">{formatPercent(share / 100)}</bdi>
            </div>
          )
        },
      },
      {
        id: 'members',
        header: t('workspaces.col_members'),
        enableSorting: false,
        meta: { width: '96px' },
        cell: ({ row }) => (
          <span className="tabular-nums">{formatNumber(Number(row.original.member_count) || 0)}</span>
        ),
      },
      {
        id: 'created',
        header: t('workspaces.col_created'),
        enableSorting: false,
        meta: { width: '132px' },
        cell: ({ row }) => (
          <bdi className="whitespace-nowrap text-muted-foreground">{formatDate(row.original.created_at)}</bdi>
        ),
      },
      {
        id: 'actions',
        header: t('table.actions'),
        enableSorting: false,
        meta: { width: '56px', align: 'end', headerSrOnly: true },
        cell: ({ row }) => {
          const ws = row.original
          const items = menuFor(ws)
          if (items.length === 0) return null
          return (
            <div className="flex justify-end">
              <KebabMenu
                label={t('workspaces.more_for', { name: isolate(ws.name) })}
                heading={ws.name}
                items={items}
                size="sm"
                className="relative z-[1]"
              />
            </div>
          )
        },
      },
    ],
    [t, pct, menuFor],
  )
}
