import type { ReactNode, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3, CalendarClock, Trash2 } from 'lucide-react'

import type { SavedReport } from '@/api/analytics'
import { Card } from '@/components/ui/card'
import { isolate } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { cn } from '@/lib/cn'
import { CHART_TYPES } from './chartTypes'

/** The saved reports: open one (it runs), or ask to delete it (the caller confirms). */
export function SavedReportsCard({ reports, loadedId, onLoad, onDelete, failure, titleRef }: {
  reports: SavedReport[]
  loadedId?: string
  onLoad: (report: SavedReport) => void
  onDelete: (report: SavedReport) => void
  /** Shown in place of the list when it could not be read: "none yet" would be untrue. */
  failure?: ReactNode
  /** The title, focusable by script: where focus goes when the row that had it is deleted. */
  titleRef?: Ref<HTMLParagraphElement>
}) {
  const { t } = useTranslation('common')
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <p ref={titleRef} tabIndex={-1} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground outline-none rtl:normal-case rtl:tracking-normal">
          {t('reports.saved_reports')}
        </p>
        {reports.length > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">
            {formatNumber(reports.length)}
          </span>
        )}
      </div>
      {failure || (reports.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('reports.none_yet')}</p>
      ))}
      <div className="max-h-56 space-y-0.5 overflow-y-auto">
        {reports.map((r) => {
          const Icon = CHART_TYPES.find((c) => c.type === r.chart_type)?.icon ?? BarChart3
          return (
            <div
              key={r.id}
              className={cn(
                'group flex items-center gap-2 rounded-md px-2 py-1',
                loadedId === r.id ? 'bg-primary/10' : 'hover:bg-muted',
              )}
            >
              <button
                type="button"
                onClick={() => onLoad(r)}
                className="flex min-w-0 flex-1 items-center gap-2 text-start"
                data-testid={`report-item-${r.id}`}
                title={r.description || r.name}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span dir="auto" className={cn('truncate text-sm', loadedId === r.id && 'font-medium')}>
                  {r.name}
                </span>
              </button>
              {r.schedule_enabled && (
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-primary" aria-label={t('reports.scheduled')} />
              )}
              <button
                type="button"
                aria-label={t('reports.delete_report', { name: isolate(r.name) })}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                onClick={() => onDelete(r)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
