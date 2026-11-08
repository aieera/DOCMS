import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { SortingState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { WidgetCard } from '@/components/dashboard/WidgetCard'
import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { DataTable } from '@/components/ui/DataTable'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import type { ReportsOverview } from './useReportsOverview'
import { largestCount, useWorkspaceSummaryColumns } from './workspaceSummaryColumns'

/** Biggest library first: the table opens on where the documents are. */
const DEFAULT_SORT: SortingState = [{ id: 'documents', desc: true }]

/**
 * Documents, members and access for every workspace, with a link to the workspace and one to the
 * Workspaces page. It describes the present (the range does not touch it) and reads only the
 * workspaces list, so the facets failing leaves it as it is.
 */
export function WorkspaceSummaryCard({ overview }: { overview: ReportsOverview }) {
  const { t } = useTranslation('common')
  const [sorting, setSorting] = useState<SortingState>(DEFAULT_SORT)
  const columns = useWorkspaceSummaryColumns(largestCount(overview.workspaces))
  const failed = overview.error.workspaces

  return (
    <WidgetCard
      title={t('reports.ws_title')}
      subtitle={t('reports.ws_sub')}
      action={(
        <Button variant="ghost" size="sm" asChild className="-me-3 print:hidden">
          <Link to="/workspaces">
            {t('workspaces.title')}
            <DirectionalIcon name="ArrowRight" />
          </Link>
        </Button>
      )}
      // The table runs edge to edge under the header, and the card clips its square corners.
      className="overflow-hidden"
      bodyClassName="px-0 pb-0"
    >
      <DataTable
        aria-label={t('reports.ws_title')}
        columns={columns}
        data={overview.workspaces}
        getRowId={(ws) => ws.id}
        density="regular"
        minWidth={640}
        frame="none"
        className="border-t"
        sorting={sorting}
        onSortingChange={setSorting}
        isLoading={overview.loading.workspaces && !failed}
        error={failed ? <ErrorState size="sm" message={t('dashboard.widgets.load_error')} onRetry={overview.refetchWorkspaces} /> : undefined}
        emptyState={<EmptyState variant="plain" size="sm" className="py-6" title={t('reports.ws_empty')} />}
      />
    </WidgetCard>
  )
}
