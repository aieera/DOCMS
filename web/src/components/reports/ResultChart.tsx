// The report chart. Chart styling follows the dataviz method: thin marks (≤24px bars, 4px rounded
// data-ends, 2px lines), hairline solid grid, recessive axes, single-series marks in the lead chart
// token, no legend for one series, a donut of at most five categories with the tail folded into a
// neutral "Other", and the table view always present as the accessibility twin. Every colour is a
// theme token (`useChartTheme`), so the chart follows light and dark.
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, CartesianGrid,
  XAxis, YAxis, Tooltip as ChartTooltip, ResponsiveContainer, Legend,
} from 'recharts'

import type { QueryResult } from '@/api/analytics'
import { OTHER_SEGMENT_COLOR, useChartTheme } from '@/components/dashboard/chartTheme'
import { useDirection } from '@/hooks/useDirection'
import { formatPercent } from '@/lib/formatters'
import { chartPoints, type ChartPoint, type PlottedChart } from './chartData'
import { fieldLabel } from './fields'
import { formatAxis, formatMeasure } from './measures'

function ChartTip({ active, payload, label, measure }: {
  active?: boolean
  payload?: Array<{ value?: number; payload?: { name: string; share?: number } }>
  label?: string
  measure: { name: string; label: string }
}) {
  if (!active || !payload?.length) return null
  const p = payload[0]
  const share = p.payload?.share
  return (
    <div className="rounded-md bg-card px-3 py-2 text-xs shadow-sm">
      <p className="font-medium text-foreground" dir="auto">{label ?? p.payload?.name ?? ''}</p>
      <p className="mt-0.5 text-muted-foreground">
        {measure.label}: <span className="font-medium text-foreground">{formatMeasure(measure.name, Number(p.value ?? 0))}</span>
        {share != null && <span> · {formatPercent(share)}</span>}
      </p>
    </div>
  )
}

export function ResultChart({ result, chartType, dimensionCount, dataset }: {
  result: QueryResult
  chartType: PlottedChart
  dimensionCount: number
  dataset: string
}) {
  const { t } = useTranslation('common')
  const theme = useChartTheme()
  const lead = theme.series[0]
  const rtl = useDirection() === 'rtl'
  const data = useMemo(() => chartPoints(result, dimensionCount, chartType), [result, dimensionCount, chartType])
  const measureName = String(result.columns[dimensionCount] ?? 'value')
  const measure = { name: measureName, label: fieldLabel(measureName, t, dataset) }
  const tip = <ChartTip measure={measure} />

  if (chartType === 'pie') {
    // One token per category; past the ramp the tail folds into a neutral "Other", found by its
    // flag and never by its label, which is translated and may also be a category's own name.
    const head = data.slice(0, theme.series.length)
    const tail = data.slice(theme.series.length)
    const slices: Array<ChartPoint & { other?: boolean }> = tail.length > 0
      ? [...head, { name: t('reports.other'), value: tail.reduce((s, d) => s + d.value, 0), other: true }]
      : head
    const total = slices.reduce((s, d) => s + d.value, 0)
    const withShare = slices.map((d) => ({ ...d, share: total > 0 ? d.value / total : 0 }))
    return (
      // aria-hidden because Recharts' Sector hardcodes an unnamed role="img" on every slice (axe
      // svg-img-alt); the table below the chart carries the same figures.
      <div aria-hidden="true" className="h-full w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={withShare}
              dataKey="value"
              nameKey="name"
              innerRadius="55%"
              outerRadius="85%"
              // 2px surface gap between segments: the spacer, not a border.
              stroke="var(--card)"
              strokeWidth={2}
              startAngle={90}
              endAngle={-270}
              rootTabIndex={-1}
            >
              {withShare.map((d, i) => (
                <Cell key={`${d.name}-${i}`} fill={d.other ? OTHER_SEGMENT_COLOR : theme.series[i]} />
              ))}
            </Pie>
            <ChartTooltip content={tip} />
            <Legend
              iconType="circle"
              iconSize={8}
              formatter={(v: string) => <span className="text-xs text-muted-foreground">{v}</span>}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
    )
  }

  // Under RTL the categories run right to left and the value axis sits on the right edge, as on
  // the dashboard chart (ADR 0108; QA #14). The end margin keeps the last category's label clear
  // of the edge on whichever side that is.
  const margin = { top: 8, bottom: 0, ...(rtl ? { left: 16, right: 0 } : { right: 16, left: 0 }) }
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke={theme.grid} />
      <XAxis
        dataKey="name"
        reversed={rtl}
        tickLine={false}
        axisLine={{ stroke: theme.grid }}
        tick={{ fontSize: 11, fill: theme.axis }}
        tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 13)}…` : v)}
      />
      <YAxis
        orientation={rtl ? 'right' : 'left'}
        tickLine={false}
        axisLine={false}
        width={52}
        tick={{ fontSize: 11, fill: theme.axis }}
        tickFormatter={(v: number) => formatAxis(measureName, v)}
      />
    </>
  )

  if (chartType === 'line') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={margin}>
          {axes}
          <ChartTooltip content={tip} />
          <Line
            type="monotone"
            dataKey="value"
            name={measure.label}
            stroke={lead}
            strokeWidth={2}
            // A filled series can be long: a dot per point only where there are few.
            dot={data.length <= 24 ? { r: 2.5, strokeWidth: 0, fill: lead } : false}
            // ≥8px marker with a 2px surface ring where it sits on the line.
            activeDot={{ r: 4.5, strokeWidth: 2, stroke: 'var(--card)' }}
          />
        </LineChart>
      </ResponsiveContainer>
    )
  }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={margin} barCategoryGap="25%">
        {axes}
        <ChartTooltip content={tip} cursor={{ fill: 'var(--muted)', opacity: 0.6 }} />
        {/* Single series → one hue (never a color per bar), thin marks, 4px rounded data-end,
            square at the baseline. */}
        <Bar dataKey="value" name={measure.label} fill={lead} maxBarSize={24} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
