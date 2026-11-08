import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { WorkspaceAccessBadge } from '@/components/workspaces/WorkspaceAccessBadge'
import { formatDate, formatNumber, intlLocale } from '@/lib/formatters'
import type { Workspace } from '@/types/api'

/** A count from the gateway (an int64, so a string): a number, or 0 when it is not one. */
const count = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/**
 * The Workspace summary table's five columns. Workspace, Documents, Members and Created sort;
 * Access is a badge and does not. `largest` is the biggest document count of all the rows, so each
 * Documents bar is as wide as its count over it (100% for the largest, nothing for 0 when every
 * workspace is empty). The name sorts in the language's own order, not by code unit.
 */
export function useWorkspaceSummaryColumns(largest: number): ColumnDef<Workspace>[] {
  const { t } = useTranslation('common')
  const locale = intlLocale()

  return useMemo<ColumnDef<Workspace>[]>(() => {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
    return [
      {
        id: 'workspace',
        header: t('workspaces.col_workspace'),
        accessorFn: (ws) => ws.name,
        sortingFn: (a, b) => collator.compare(a.original.name, b.original.name),
        cell: ({ row }) => {
          const ws = row.original
          const description = ws.description?.trim()
          return (
            // `w-0 min-w-full`: the cell sets the width, so a long name is cut off with an ellipsis
            // instead of widening the column.
            <div className="w-0 min-w-full">
              <div dir="auto" title={ws.name} className="truncate text-sm font-medium leading-5">
                <Link
                  to="/workspaces/$workspaceId"
                  params={{ workspaceId: ws.id }}
                  className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {ws.name}
                </Link>
              </div>
              {description && (
                <div dir="auto" title={description} className="truncate text-xs leading-4 text-muted-foreground">
                  {description}
                </div>
              )}
            </div>
          )
        },
      },
      {
        id: 'access',
        header: t('workspaces.col_access'),
        enableSorting: false,
        meta: { width: '110px' },
        cell: ({ row }) => (
          <WorkspaceAccessBadge sharedWithCount={row.original.shared_with_count} memberCount={row.original.member_count} />
        ),
      },
      {
        id: 'documents',
        header: t('dashboard.widgets.col_documents'),
        accessorFn: (ws) => count(ws.document_count),
        meta: { width: '120px' },
        cell: ({ row }) => {
          const documents = count(row.original.document_count)
          return (
            <div className="flex items-center gap-2">
              <span className="min-w-4 text-sm font-medium tabular-nums">{formatNumber(documents)}</span>
              {/* The count beside it carries the figure; the bar is decoration. */}
              <span aria-hidden="true" className="block h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-muted">
                <span
                  data-testid="ws-doc-bar"
                  className="block h-full rounded-full bg-chart-1"
                  style={{ width: `${largest > 0 ? (documents / largest) * 100 : 0}%` }}
                />
              </span>
            </div>
          )
        },
      },
      {
        id: 'members',
        header: t('workspaces.col_members'),
        accessorFn: (ws) => count(ws.member_count),
        meta: { width: '80px', align: 'end' },
        cell: ({ row }) => <span className="tabular-nums">{formatNumber(count(row.original.member_count))}</span>,
      },
      {
        id: 'created',
        header: t('workspaces.col_created'),
        accessorFn: (ws) => Date.parse(ws.created_at) || 0,
        meta: { width: '110px' },
        cell: ({ row }) => (
          <bdi className="whitespace-nowrap text-muted-foreground">{formatDate(row.original.created_at)}</bdi>
        ),
      },
    ]
  }, [t, locale, largest])
}

/** The largest document count of the workspaces: what the Documents bars are measured against. */
export function largestCount(workspaces: Workspace[]): number {
  return workspaces.reduce((max, ws) => Math.max(max, count(ws.document_count)), 0)
}
