import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Crown, Hash, Layers } from 'lucide-react'

import type { QueryResult } from '@/api/analytics'
import { Card } from '@/components/ui/card'
import { formatNumber, formatPercent } from '@/lib/formatters'
import { fieldLabel, formatDimensionValue } from './fields'
import { formatMeasure } from './measures'

// SummaryTiles: the headline row (total, group count, largest group). Stat-tile contract from the
// dataviz method: sentence-case label, semibold value, a secondary context line, which wraps to
// two lines rather than being cut (QA #11).
export function SummaryTiles({ result, dimCount, dataset }: {
  result: QueryResult
  dimCount: number
  dataset: string
}) {
  const { t } = useTranslation('common')
  const stats = useMemo(() => {
    if (dimCount < 1 || result.rows.length === 0) return null
    const dims = result.columns.slice(0, dimCount).map(String)
    let total = 0
    let top: { name: string; value: number } | null = null
    for (const row of result.rows) {
      const v = Number(row[dimCount] ?? 0)
      total += v
      if (!top || v > top.value) top = { name: dims.map((d, i) => formatDimensionValue(d, row[i])).join(' · '), value: v }
    }
    return { total, top }
  }, [result, dimCount])
  if (!stats) return null

  const measureName = String(result.columns[dimCount] ?? 'count')
  const share = stats.total > 0 && stats.top ? stats.top.value / stats.total : 0
  const groupField = fieldLabel(String(result.columns[0] ?? ''), t, dataset)
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <StatTile
        icon={Hash}
        label={fieldLabel(measureName, t, dataset)}
        value={formatMeasure(measureName, stats.total)}
        sub={t('reports.kpi_total_sub')}
      />
      <StatTile
        icon={Layers}
        label={t('reports.groups')}
        value={formatNumber(result.rows.length)}
        sub={t('reports.kpi_groups_sub', { field: groupField })}
      />
      {stats.top && (
        <StatTile
          icon={Crown}
          label={t('reports.kpi_top')}
          value={stats.top.name}
          sub={t('reports.kpi_top_sub', { value: formatMeasure(measureName, stats.top.value), share: formatPercent(share) })}
          valueTitle={stats.top.name}
        />
      )}
    </div>
  )
}

function StatTile({ icon: Icon, label, value, sub, valueTitle }: {
  icon: typeof Hash
  label: string
  value: string
  sub?: string
  valueTitle?: string
}) {
  return (
    <Card className="flex items-start gap-3 p-4">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        {/* A figure follows the page's direction, like the label above it; only a group's name, which a
            person wrote, reads in its own script (`dir="auto"` on digits is left to right, so in Arabic the
            number sat at the far edge from its label). */}
        <p className="truncate text-xl font-semibold" dir={valueTitle ? 'auto' : undefined} title={valueTitle}>{value}</p>
        {sub && <p className="line-clamp-2 text-xs text-muted-foreground" title={sub}>{sub}</p>}
      </div>
    </Card>
  )
}
