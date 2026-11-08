// The report builder's state (ADR 0119): what to query, the last result, saved reports, and the
// failure of each. It lives in a hook so a parent can keep it while the builder is out of view.
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  listDatasets, runQuery, listReports, deleteReport, toCSV,
  type AnalyticsQuery, type QueryResult, type SavedReport,
} from '@/api/analytics'
import { httpStatus, readErrorMessage } from '@/api/client'
import { useAppMutation } from '@/hooks/useAppMutation'
import { downloadCsv } from '@/lib/download'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { fieldLabel } from './fields'
import type { ChartType } from './SaveReportDialog'

// The builder reports every failure itself, so the client's generic toast stays out (PF-17).
const SILENT = { suppressErrorToast: true }

// Quick-start presets shown on the empty state — one click to a first
// chart, which doubles as a worked example of the builder. Storage is
// grouped by file format: the item type (file / note / wiki) reads like
// the document class next to it and says little about storage (QA #11).
export const PRESETS: Array<{ labelKey: string; query: AnalyticsQuery; chart: ChartType }> = [
  {
    labelKey: 'reports.preset_by_class',
    chart: 'bar',
    query: { dataset: 'documents', dimensions: ['document_class'], measures: ['count'] },
  },
  {
    labelKey: 'reports.preset_uploads',
    chart: 'line',
    query: { dataset: 'documents', dimensions: ['created_month'], measures: ['count'] },
  },
  {
    labelKey: 'reports.preset_storage_by_format',
    chart: 'pie',
    query: { dataset: 'documents', dimensions: ['mime_type'], measures: ['total_size_bytes'] },
  },
]

export type ReportBuilderState = ReturnType<typeof useReportBuilder>

/**
 * `enabled: false` fires no `/analytics/*` read, for a viewer who may not use the builder. `hidden`
 * says the builder is out of view while it keeps working, so a run that fails then is also a toast.
 */
export function useReportBuilder({ enabled = true, hidden = false }: { enabled?: boolean; hidden?: boolean } = {}) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const datasetsQuery = useQuery({
    queryKey: ['analytics-datasets'], queryFn: () => listDatasets(SILENT), enabled,
  })
  const reportsQuery = useQuery({
    queryKey: ['analytics-reports'], queryFn: () => listReports(SILENT), enabled,
  })
  const datasets = datasetsQuery.data
  const reports = reportsQuery.data

  // ---- builder state ------------------------------------------------
  const [dataset, setDataset] = useState('documents')
  const [dimensions, setDimensions] = useState<string[]>(['document_class'])
  const [measures, setMeasures] = useState<string[]>(['count'])
  const [filters, setFilters] = useState<Array<{ field: string; values: string }>>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [chartType, setChartType] = useState<ChartType>('bar')
  const [result, setResult] = useState<QueryResult | null>(null)
  // Dimension count and dataset SNAPSHOTTED at run time — the chart must not read
  // the live builder state, or toggling a chip after Run corrupts the
  // rendering against the stale result (review finding).
  const [resultDimCount, setResultDimCount] = useState(0)
  const [resultDataset, setResultDataset] = useState('documents')
  // The name the result's CSV takes, snapshotted with it: a report that failed to open must not
  // name the rows of the one still on screen.
  const [resultName, setResultName] = useState<string | null>(null)
  // What the latest run asked for: Retry repeats it, whatever the builder holds by then.
  const [lastQuery, setLastQuery] = useState<AnalyticsQuery | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  // Set when the builder was loaded from a saved report (Save = update).
  const [loadedReport, setLoadedReport] = useState<SavedReport | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SavedReport | null>(null)
  // Each run's number. Only the latest may land: a slower earlier run, or one from before a
  // dataset change, would put its rows under the report or the dataset the page now shows.
  const latestRun = useRef(0)
  // A ref, not `del.isSuccess`: the dialog can close before the mutation's status has caught up.
  const reportDeleted = useRef(false)

  const ds = (datasets ?? []).find((d) => d.name === dataset)

  const buildQuery = (): AnalyticsQuery => {
    const f: Record<string, string[]> = {}
    for (const { field, values } of filters) {
      const vals = values.split(',').map((v) => v.trim()).filter(Boolean)
      if (field && vals.length) f[field] = vals
    }
    const tr: { from?: string; to?: string } = {}
    if (from) tr.from = new Date(from).toISOString()
    if (to) tr.to = new Date(to).toISOString()
    return {
      dataset,
      dimensions,
      measures,
      filters: Object.keys(f).length ? f : undefined,
      time_range: tr.from || tr.to ? tr : undefined,
    }
  }

  // Run accepts an explicit query so saved reports and presets execute
  // exactly what was clicked, not whatever the async state happens to be.
  // Plain useMutation: a failure is shown in the results (`run.error`), not toasted.
  const run = useMutation({
    mutationFn: async (q?: AnalyticsQuery) => {
      const query = q ?? buildQuery()
      const id = ++latestRun.current
      setLastQuery(query)
      const res = await runQuery(query, SILENT)
      return { res, dims: query.dimensions.length, dataset: query.dataset, id }
    },
    onSuccess: ({ res, dims, dataset: ran, id }) => {
      if (id !== latestRun.current) return
      setResult(res)
      setResultDimCount(dims)
      setResultDataset(ran)
      // Read as the run lands: react-query hands a pending mutation each render's options, so
      // this is the report the run was started for, not the one before it.
      setResultName(loadedReport?.name ?? null)
    },
  })
  const retryRun = () => { if (lastQuery) run.mutate(lastQuery) }
  const forbidden = httpStatus(run.error) === 403
  const runFailure = forbidden ? t('reports.admin_only') : readErrorMessage(run.error) ?? t('reports.query_failed')

  // A failure's inline row cannot be seen from the Overview, so a failure that lands there is also a
  // toast. Each failure is looked at once, as it lands: `run.error` is only ever the latest run's,
  // and leaving the tab later does not announce one already read there.
  const lastFailure = useRef<unknown>(null)
  useEffect(() => {
    if (run.error === lastFailure.current) return
    lastFailure.current = run.error
    if (run.error && hidden) notify.error(runFailure)
  }, [run.error, runFailure, hidden])

  const del = useAppMutation({
    mutationFn: (id: string) => deleteReport(id, SILENT),
    onSuccess: (_, id) => {
      reportDeleted.current = true
      setDeleteTarget(null)
      setLoadedReport((cur) => (cur?.id === id ? null : cur))
      notify.success(t('reports.deleted'))
      void qc.invalidateQueries({ queryKey: ['analytics-reports'] })
    },
    defaultErrorMessage: t('reports.delete_error'),
  })
  const confirmDelete = () => { if (deleteTarget) del.mutate(deleteTarget.id) }
  /** Whether the delete dialog is closing on a delete that went through; true once for each. */
  const takeReportDeleted = () => {
    const deleted = reportDeleted.current
    reportDeleted.current = false
    return deleted
  }

  const applyQueryToBuilder = (q: AnalyticsQuery, chart: ChartType) => {
    setDataset(q.dataset)
    setDimensions(q.dimensions ?? [])
    setMeasures(q.measures ?? [])
    setFilters(Object.entries(q.filters ?? {}).map(([field, vals]) => ({ field, values: vals.join(', ') })))
    setFrom(q.time_range?.from ? q.time_range.from.slice(0, 10) : '')
    setTo(q.time_range?.to ? q.time_range.to.slice(0, 10) : '')
    setChartType(chart)
  }

  // Loading a saved report also RUNS it — a report you have to re-run
  // by hand after clicking it isn't "saved", it's a form preset.
  const loadReport = (r: SavedReport) => {
    setLoadedReport(r)
    applyQueryToBuilder(r.query, r.chart_type)
    run.mutate(r.query)
  }

  const runPreset = (p: (typeof PRESETS)[number]) => {
    setLoadedReport(null)
    applyQueryToBuilder(p.query, p.chart)
    run.mutate(p.query)
  }

  const onReportSaved = (r: SavedReport) => {
    setSaveOpen(false)
    setLoadedReport(r)
    setResultName(r.name)
    void qc.invalidateQueries({ queryKey: ['analytics-reports'] })
  }

  const toggle = (list: string[], setList: (v: string[]) => void, name: string, max?: number) => {
    if (list.includes(name)) setList(list.filter((x) => x !== name))
    else if (!max || list.length < max) setList([...list, name])
    else notify.error(t('reports.at_most', { max: formatNumber(max) }))
  }

  const exportCsv = () => {
    if (result) downloadCsv(`${resultName ?? 'report'}.csv`, toCSV(result))
  }

  const measureName = String(result?.columns[resultDimCount] ?? measures[0] ?? 'count')
  const chartTitle = result
    ? t('reports.chart_title', {
      measure: fieldLabel(measureName, t, resultDataset),
      dimensions: resultDimCount > 0
        ? result.columns.slice(0, resultDimCount).map((c) => fieldLabel(String(c), t, resultDataset)).join(' · ')
        : t('reports.chart_total'),
    })
    : ''

  const changeDataset = (name: string) => {
    setDataset(name)
    setDimensions([])
    setMeasures(['count'])
    setFilters([])
    setResult(null)
    setLoadedReport(null)
    setLastQuery(null)
    latestRun.current += 1
    run.reset()
  }

  return {
    datasets,
    reports,
    // Only a read that has nothing to show: a failed background refresh keeps the list it has.
    datasetsError: datasetsQuery.isLoadingError ? datasetsQuery.error : null,
    reportsError: reportsQuery.isLoadingError ? reportsQuery.error : null,
    refetchDatasets: () => { void datasetsQuery.refetch() },
    refetchReports: () => { void reportsQuery.refetch() },
    ds,
    dataset,
    changeDataset,
    dimensions,
    setDimensions,
    measures,
    setMeasures,
    filters,
    setFilters,
    from,
    setFrom,
    to,
    setTo,
    chartType,
    setChartType,
    result,
    resultDimCount,
    resultDataset,
    resultName,
    lastQuery,
    saveOpen,
    setSaveOpen,
    loadedReport,
    setLoadedReport,
    deleteTarget,
    setDeleteTarget,
    buildQuery,
    run,
    retryRun,
    /** The last run failed with HTTP 403: the viewer may not run reports, so retrying cannot help. */
    forbidden,
    /** What to say about the last run's failure. */
    runFailure,
    del,
    confirmDelete,
    takeReportDeleted,
    applyQueryToBuilder,
    loadReport,
    runPreset,
    onReportSaved,
    toggle,
    exportCsv,
    canExport: result !== null,
    canSave: measures.length > 0,
    measureName,
    chartTitle,
  }
}
