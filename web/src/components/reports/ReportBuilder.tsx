// Report builder (ADR 0119): pick dataset → dimensions/measures/filters, run against the governed
// query API, chart + table, save + schedule. The state is the caller's (`useReportBuilder`); the
// chart, the tiles, the table and the save dialog are the siblings here; fields and time buckets
// are named for people in fields.ts and timeBuckets.ts (QA 2026-11-04 #11).
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3, Play, Plus, X } from 'lucide-react'

import { httpStatus } from '@/api/client'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import { Card } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { Input } from '@/components/ui/shadcn/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/shadcn/select'
import { isolate } from '@/lib/bidi'
import { cn } from '@/lib/cn'
import { BuilderStep, Chip } from './BuilderParts'
import { ChartTypeSwitch } from './ChartTypeSwitch'
import { datasetLabel, fieldHint, fieldLabel } from './fields'
import { ResultChart } from './ResultChart'
import { ResultTable } from './ResultTable'
import { SavedReportsCard } from './SavedReportsCard'
import { SaveReportDialog } from './SaveReportDialog'
import { SummaryTiles } from './SummaryTiles'
import { PRESETS, type ReportBuilderState } from './useReportBuilder'

export function ReportBuilder({ builder }: { builder: ReportBuilderState }) {
  const { t } = useTranslation('common')
  const savedTitle = useRef<HTMLParagraphElement>(null)
  const { deleteTarget } = builder
  return (
    <>
      {/* On paper the results alone: `print:block`, or they would fill the rail's empty column. */}
      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)] print:block">
        {/* ---- left rail: saved reports + builder ------------------- */}
        <div className="space-y-4 print:hidden">
          <SavedReportsCard
            reports={builder.reports ?? []}
            loadedId={builder.loadedReport?.id}
            onLoad={builder.loadReport}
            onDelete={builder.setDeleteTarget}
            titleRef={savedTitle}
            failure={builder.reportsError && <ReadFailure error={builder.reportsError} onRetry={builder.refetchReports} />}
          />
          <BuilderRail builder={builder} />
        </div>
        <BuilderResults builder={builder} />
      </div>

      {builder.saveOpen && (
        <SaveReportDialog
          existing={builder.loadedReport}
          query={builder.buildQuery()}
          chartType={builder.chartType}
          onClose={() => builder.setSaveOpen(false)}
          onSaved={builder.onReportSaved}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        // Cancel and Confirm are disabled while the delete is on its way; Escape has to be told.
        onOpenChange={(open) => { if (!open && !builder.del.isPending) builder.setDeleteTarget(null) }}
        title={deleteTarget ? t('reports.delete_confirm', { name: isolate(deleteTarget.name) }) : t('actions.delete')}
        description={t('reports.delete_report_desc')}
        confirmLabel={t('actions.delete')}
        destructive
        loading={builder.del.isPending}
        onConfirm={builder.confirmDelete}
        onCloseAutoFocus={(event) => {
          // A confirmed delete takes the opener away with its row. Cancel, or Escape after a
          // failure, leaves it where it was, to get focus back as usual.
          if (!builder.takeReportDeleted()) return
          event.preventDefault()
          savedTitle.current?.focus()
        }}
      />
    </>
  )
}

/** A read that failed, in the place of what it would have filled. */
function ReadFailure({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useTranslation('common')
  const forbidden = httpStatus(error) === 403
  return (
    <ErrorState
      size="sm"
      message={forbidden ? t('reports.admin_only') : t('dashboard.widgets.load_error')}
      onRetry={forbidden ? undefined : onRetry}
    />
  )
}

function BuilderRail({ builder }: { builder: ReportBuilderState }) {
  const { t } = useTranslation('common')
  const { dataset, datasets, ds, dimensions, measures, filters, from, to, run, setFilters, toggle } = builder
  return (
    <Card className="overflow-hidden">
      <p className="border-b border-border px-4 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground rtl:normal-case rtl:tracking-normal">
        {t('reports.query_builder')}
      </p>
      {builder.datasetsError ? (
        <div className="p-3">
          <ReadFailure error={builder.datasetsError} onRetry={builder.refetchDatasets} />
        </div>
      ) : (
        <>
          <div className="divide-y divide-border">
            <BuilderStep n={1} title={t('reports.dataset')}>
              <Select value={dataset} onValueChange={builder.changeDataset}>
                <SelectTrigger aria-label={t('reports.dataset')} data-testid="dataset-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(datasets ?? []).map((d) => (
                    <SelectItem key={d.name} value={d.name}>{datasetLabel(d.name, t)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </BuilderStep>

            <BuilderStep n={2} title={t('reports.group_by')} hint={t('reports.hint_max3')}>
              <div className="flex flex-wrap gap-1.5">
                {(ds?.dimensions ?? []).map((d) => (
                  <Chip
                    key={d}
                    selected={dimensions.includes(d)}
                    onClick={() => toggle(dimensions, builder.setDimensions, d, 3)}
                    testid={`dim-${d}`}
                    title={fieldHint(d, t)}
                  >
                    {fieldLabel(d, t, dataset)}
                  </Chip>
                ))}
              </div>
            </BuilderStep>

            <BuilderStep n={3} title={t('reports.measure')}>
              <div className="flex flex-wrap gap-1.5">
                {(ds?.measures ?? []).map((m) => (
                  <Chip key={m} selected={measures.includes(m)} onClick={() => toggle(measures, builder.setMeasures, m)} testid={`measure-${m}`}>
                    {fieldLabel(m, t, dataset)}
                  </Chip>
                ))}
              </div>
            </BuilderStep>

            <BuilderStep
              n={4}
              title={t('reports.refine')}
              hint={t('reports.hint_optional')}
              action={
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setFilters((f) => [...f, { field: ds?.dimensions[0] ?? '', values: '' }])}>
                  <Plus className="h-3 w-3" /> {t('reports.filter')}
                </Button>
              }
            >
              {filters.map((f, i) => (
                <div key={i} className="mb-1.5 flex items-center gap-1">
                  <Select
                    value={f.field || undefined}
                    onValueChange={(v) => setFilters((fs) => fs.map((x, xi) => (xi === i ? { ...x, field: v } : x)))}
                  >
                    <SelectTrigger aria-label={t('reports.filter_field')} className="h-7 w-32 shrink-0 px-2 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(ds?.dimensions ?? []).map((d) => (
                        <SelectItem key={d} value={d}>{fieldLabel(d, t, dataset)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={f.values}
                    placeholder={t('reports.filter_values')}
                    aria-label={t('reports.filter_values')}
                    onChange={(e) => setFilters((fs) => fs.map((x, xi) => (xi === i ? { ...x, values: e.target.value } : x)))}
                    className="h-7 flex-1 text-xs"
                  />
                  <button
                    type="button"
                    aria-label={t('reports.remove_filter')}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded"
                    onClick={() => setFilters((fs) => fs.filter((_, xi) => xi !== i))}
                  >
                    <X className="h-3.5 w-3.5 text-destructive" />
                  </button>
                </div>
              ))}
              {/* One date per row at the rail's full width: side by side, the native date
                  inputs were too narrow for their text and calendar button (QA #11). */}
              <div className="grid grid-cols-1 gap-2" data-testid="report-dates">
                <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  {t('reports.from')}
                  <Input type="date" dir="ltr" value={from} onChange={(e) => builder.setFrom(e.target.value)} className="h-8 w-full" />
                </label>
                <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  {t('reports.to')}
                  <Input type="date" dir="ltr" value={to} onChange={(e) => builder.setTo(e.target.value)} className="h-8 w-full" />
                </label>
              </div>
            </BuilderStep>
          </div>

          <div className="border-t border-border p-3">
            <Button
              className="w-full"
              onClick={() => run.mutate(undefined)}
              disabled={run.isPending || measures.length === 0}
              loading={run.isPending}
              data-testid="run-query"
            >
              {!run.isPending && <Play className="h-4 w-4" />} {t('reports.run_query')}
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}

function BuilderResults({ builder }: { builder: ReportBuilderState }) {
  const { t } = useTranslation('common')
  const { chartType, chartTitle, forbidden, result, resultDataset, resultDimCount, run } = builder
  return (
    <div className="min-w-0 space-y-4">
      {/* Above what was on screen: a failed run takes neither the last result nor the presets away. */}
      {run.isError && (
        <div role="alert">
          <ErrorState
            size="sm"
            message={builder.runFailure}
            onRetry={forbidden ? undefined : builder.retryRun}
          />
        </div>
      )}
      {!result ? (
        <Card className="flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
            <BarChart3 className="h-7 w-7" />
          </span>
          <div>
            <h2 className="text-base font-semibold">{t('reports.build_first')}</h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
              {t('reports.build_first_desc')}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {PRESETS.map((p) => (
              <Button key={p.labelKey} size="sm" variant="outline" onClick={() => builder.runPreset(p)}>
                {t(p.labelKey)}
              </Button>
            ))}
          </div>
        </Card>
      ) : (
        /* Hold the previous render at reduced opacity while a re-run
           is in flight — no skeleton flash, no layout jump. */
        <div className={cn('space-y-4 transition-opacity', run.isPending && 'opacity-60')}>
          <SummaryTiles result={result} dimCount={resultDimCount} dataset={resultDataset} />

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 className="min-w-0 truncate text-sm font-semibold" title={chartTitle}>{chartTitle}</h2>
              <div className="print:hidden">
                <ChartTypeSwitch value={chartType} onChange={builder.setChartType} />
              </div>
            </div>
            {chartType !== 'table' && resultDimCount >= 1 && (
              <div className="h-80 px-4 pb-2 pt-4">
                <ResultChart result={result} chartType={chartType} dimensionCount={resultDimCount} dataset={resultDataset} />
              </div>
            )}
            {/* The table is the accessibility twin of the chart — always rendered. */}
            <ResultTable result={result} dimCount={resultDimCount} dataset={resultDataset} />
          </Card>
        </div>
      )}
    </div>
  )
}
