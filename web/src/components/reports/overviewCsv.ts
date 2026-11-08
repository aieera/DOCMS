import type { QueryResult } from '@/api/analytics'
import { breakdownOf } from './breakdown'
import type { ReportsOverview } from './useReportsOverview'

/** A count for a cell: a number, or empty for one that is not (never "NaN"). */
function count(v: number | string | null | undefined): number | '' {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : ''
}

/**
 * The Overview as one long-form table, `section,label,value`, for `toCSV` (which defuses a leading
 * `= + - @`, so a workspace named `=HYPERLINK(...)` is saved as text) and `downloadCsv`. Sections
 * in order: `note`, `kpi` (documents, workspaces, drafts, awaiting_approval), `documents_added` (one
 * row per month of the selected range, labelled `yyyy-mm`), `workspace`, `file_type`, `contributor`.
 * The last two are top-five lists, closed at their totals by an `other` row, as on the Breakdown card.
 *
 * A source that is out contributes nothing rather than a wrong figure: with the facets failed or
 * stripped, the rows they feed (drafts, awaiting approval, months, file types, contributors) are
 * left out; with the workspaces failed, the documents and workspaces figures and the workspace
 * rows are. A KPI whose figure is unknown is left out too. Whoever is sent the file was not looking
 * at the page, so each thing left out opens the file as `note,<what>,unavailable`. With nothing
 * else to say there are no rows at all. Values are raw numbers, not formatted.
 */
export function buildOverviewCsv(overview: ReportsOverview): QueryResult {
  const { kpis } = overview
  const facets = !overview.unavailable && !overview.error.facets
  const workspaces = !overview.error.workspaces
  const rows: unknown[][] = []
  const notes: unknown[][] = []
  const leftOut = (...labels: string[]) => {
    for (const label of labels) notes.push(['note', label, 'unavailable'])
  }
  const kpi = (label: string, value: number | undefined, sourceUp: boolean) => {
    if (sourceUp && value !== undefined) rows.push(['kpi', label, value])
    else leftOut(label)
  }

  kpi('documents', kpis.documents, workspaces)
  kpi('workspaces', kpis.workspaces, workspaces)
  kpi('drafts', kpis.drafts, facets)
  kpi('awaiting_approval', kpis.inReview, facets)
  if (facets) {
    // The points are midnight UTC on the 1st of each month: the ISO string's first seven characters.
    for (const p of overview.activity) rows.push(['documents_added', p.iso.slice(0, 7), p.value])
  } else leftOut('documents_added')
  if (workspaces) {
    for (const w of overview.workspaces) rows.push(['workspace', w.name, count(w.document_count)])
  } else leftOut('workspace')
  if (facets) {
    for (const s of breakdownOf('type', overview, 'other').rows) rows.push(['file_type', s.label, s.value])
    for (const s of breakdownOf('contributor', overview, 'other').rows) rows.push(['contributor', s.label, s.value])
  } else leftOut('file_type', 'contributor')

  return { columns: ['section', 'label', 'value'], rows: rows.length ? [...notes, ...rows] : [] }
}
