import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { Download, Printer, Save } from 'lucide-react'

import { toCSV } from '@/api/analytics'
import { Button } from '@/components/ui/shadcn/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/shadcn/select'
import { downloadCsv } from '@/lib/download'
import { buildOverviewCsv } from './overviewCsv'
import { parseReportRange, type ReportRange } from './reportsRange'
import type { ReportBuilderState } from './useReportBuilder'
import type { ReportsOverview } from './useReportsOverview'

const RANGES: Array<{ value: ReportRange; labelKey: string }> = [
  { value: '12m', labelKey: 'dashboard.widgets.last_12_months' },
  { value: '6m', labelKey: 'reports.range_6m' },
  { value: 'ytd', labelKey: 'reports.range_ytd' },
]

/** The Overview's header actions: the range, which lives in the URL, and the CSV of what is loaded. */
export function OverviewActions({ overview, onRangeChange }: {
  overview: ReportsOverview
  onRangeChange: (range: ReportRange) => void
}) {
  const { t } = useTranslation('common')
  const rangeId = useId()
  const csv = buildOverviewCsv(overview)
  // Both sources answered, and at least one with figures: with both down the file would be a header.
  const canExport = !overview.loading.facets && !overview.loading.workspaces && csv.rows.length > 0
  const exportCsv = () => {
    // The viewer's own date: the months inside are UTC, but this names the day they saved it.
    downloadCsv(`sedoc-overview-${overview.range}-${format(new Date(), 'yyyy-MM-dd')}.csv`, toCSV(csv))
  }

  return (
    <>
      <label htmlFor={rangeId} className="sr-only">{t('reports.range_label')}</label>
      <Select value={overview.range} onValueChange={(v) => onRangeChange(parseReportRange(v))}>
        <SelectTrigger id={rangeId} className="sm:w-[180px]"><SelectValue /></SelectTrigger>
        <SelectContent>
          {RANGES.map((r) => <SelectItem key={r.value} value={r.value}>{t(r.labelKey)}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button onClick={exportCsv} disabled={!canExport}>
        <Download className="h-4 w-4" /> {t('adm.aud.export')}
      </Button>
    </>
  )
}

/** The Custom tab's header actions, each disabled by the builder's own state. */
export function CustomActions({ builder }: { builder: ReportBuilderState }) {
  const { t } = useTranslation('common')
  return (
    <>
      <Button variant="outline" size="sm" onClick={builder.exportCsv} disabled={!builder.canExport} data-testid="export-csv">
        <Download className="h-3.5 w-3.5" /> {t('reports.csv')}
      </Button>
      <Button variant="outline" size="sm" onClick={() => window.print()} disabled={!builder.canExport}>
        <Printer className="h-3.5 w-3.5" /> {t('reports.pdf')}
      </Button>
      <Button size="sm" onClick={() => builder.setSaveOpen(true)} disabled={!builder.canSave} data-testid="save-report">
        <Save className="h-3.5 w-3.5" /> {builder.loadedReport ? t('reports.save_changes') : t('reports.save')}
      </Button>
    </>
  )
}
