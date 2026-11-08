import { BreakdownCard } from './BreakdownCard'
import { DocumentsAddedCard, type DocumentsAddedCardProps } from './DocumentsAddedCard'
import { HighlightsCard } from './HighlightsCard'
import { OverviewKpis } from './OverviewKpis'
import { rangeLabel } from './reportsRange'
import type { ReportsOverview } from './useReportsOverview'
import { WorkspaceSummaryCard } from './WorkspaceSummaryCard'

/** Where the facets are, for the one card that has a state of its own. Failed beats stripped beats loading. */
function facetsState(o: ReportsOverview): DocumentsAddedCardProps['state'] {
  if (o.error.facets) return 'error'
  if (o.unavailable) return 'unavailable'
  if (o.loading.facets) return 'loading'
  return 'ready'
}

/**
 * The Overview tab: four KPI cards, then Documents added beside Highlights, then Breakdown beside
 * the Workspace summary, on a 12-column grid. Everything is a full row below the wide breakpoint
 * (the KPIs two across from the shell breakpoint); each cell is a grid so its card fills the row.
 * The second pair stays full rows up to 1400px: the summary table needs 640px, which seven columns
 * do not give it until 1401. From there Breakdown keeps its own height: the table has no cap, and a
 * long one would otherwise stretch nine rows of bars into a tall blank card.
 */
export function ReportsOverviewPanel({ overview }: { overview: ReportsOverview }) {
  return (
    <div className="grid grid-cols-12 gap-4">
      <OverviewKpis overview={overview} />
      <div className="col-span-12 grid min-w-0 wide:col-span-8">
        <DocumentsAddedCard
          points={overview.activity}
          rangeLabel={rangeLabel(overview.activity)}
          state={facetsState(overview)}
          onRetry={overview.refetchFacets}
        />
      </div>
      <div className="col-span-12 grid min-w-0 wide:col-span-4">
        <HighlightsCard overview={overview} />
      </div>
      <div className="col-span-12 grid min-w-0 min-[1401px]:col-span-5 min-[1401px]:self-start">
        <BreakdownCard overview={overview} />
      </div>
      <div className="col-span-12 grid min-w-0 min-[1401px]:col-span-7">
        <WorkspaceSummaryCard overview={overview} />
      </div>
    </div>
  )
}
