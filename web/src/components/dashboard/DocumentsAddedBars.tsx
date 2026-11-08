import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { LabelProps } from 'recharts'

import { useDirection } from '@/hooks/useDirection'
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion'
import { formatNumber } from '@/lib/formatters'
import { ChartDataTable } from './ChartDataTable'
import { useChartTheme } from './chartTheme'
import type { Point } from './metrics'

// "1.2K" rather than "1,200": a bar label sits in a band ~25px wide on a phone.
const compact = (n: number) => formatNumber(n, { notation: 'compact' })

// A bar takes 80% of its band: Recharts' default gap is 10% of the band on each side.
const BAR_SHARE_OF_BAND = 0.8
// What a 12px, medium-weight label takes per character, near enough in both faces: measured in
// Chromium, "2.3K" is 27px, "999K" 29 and «2.3 ألف» about 40.
const LABEL_CHAR_PX = 6.5
// How far a label may run past its band. Neighbouring figures like "2.3K" on a phone have always
// touched, and stay readable; a wider one prints over the next month's.
const LABEL_OVERHANG_PX = 6

/** A label wider than the band it stands in would print over its neighbour's. */
const fitsBand = (text: string, barWidth: number) =>
  text.length * LABEL_CHAR_PX <= barWidth / BAR_SHARE_OF_BAND + LABEL_OVERHANG_PX

/**
 * Value above a bar. Nothing is drawn for a month with no documents, or where the figure is wider
 * than its band: «2.3 ألف» on a phone. The tooltip, the axis and the hidden table still carry it.
 */
function BarValueLabel({ x, y, width, value }: LabelProps) {
  const n = Number(value)
  if (!(n > 0)) return null
  const text = compact(n)
  if (!fitsBand(text, Number(width))) return null
  return (
    <text
      x={Number(x) + Number(width) / 2}
      y={Number(y) - 6}
      textAnchor="middle"
      fontSize={12}
      fontWeight={500}
      fill="var(--foreground)"
    >
      {text}
    </text>
  )
}

export interface DocumentsAddedBarsProps {
  points: Point[]
  /** The text alternative announced for the whole chart (WCAG 1.1.1). */
  ariaLabel: string
  /** Chart height in px. The dashboard card uses 180. */
  height?: number
  /** Caption of the hidden data table that carries the numbers for assistive tech. */
  tableCaption: string
  /** Headers of that table: the month column, then the documents column (also the tooltip's series name). */
  columnLabels: [string, string]
}

/**
 * Documents added per month, as bars: the chart without its card. One `role="img"`
 * wrapper with the Recharts bars, and beside it a screen-reader-only table of the same
 * numbers. The caller owns the frame, the state handling and the sentences.
 *
 * Under RTL the months run right to left and the value axis moves to the right edge
 * (ADR 0108); the bars' value labels are placed from each bar's own x/width, so they
 * follow without extra work. The ticks are anchored at their `end` in both directions:
 * under `direction: rtl` that is the text's left edge, so they run outward from the plot,
 * not back over the bars, and the axis is wider there because «2.3 ألف» is. Under
 * `prefers-reduced-motion` the bars are drawn in their final state on the first render.
 */
export function DocumentsAddedBars({
  points, ariaLabel, height = 180, tableCaption, columnLabels,
}: DocumentsAddedBarsProps) {
  const theme = useChartTheme()
  const reduced = usePrefersReducedMotion()
  const dir = useDirection()

  return (
    <>
      <div className="w-full" style={{ height }} role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height="100%">
          {/* top: 20 leaves room for the value label above the tallest bar. */}
          <BarChart data={points} margin={{ top: 20, right: 0, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={theme.grid} strokeDasharray="4 4" vertical={false} />
            <XAxis
              dataKey="label"
              reversed={dir === 'rtl'}
              tick={{ fontSize: 12, fill: theme.axis }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              orientation={dir === 'rtl' ? 'right' : 'left'}
              tick={{ fontSize: 12, fill: theme.axis, textAnchor: 'end' }}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              tickFormatter={compact}
              width={dir === 'rtl' ? 52 : 36}
            />
            <Tooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.6 }}
              contentStyle={{
                background: 'var(--popover)',
                border: '1px solid var(--border)',
                borderRadius: '12px',
                color: 'var(--popover-foreground)',
                fontSize: '12px',
              }}
              labelStyle={{ color: 'var(--muted-foreground)' }}
              formatter={(value: number) => [formatNumber(value), columnLabels[1]]}
            />
            <Bar
              dataKey="value"
              fill={theme.series[0]}
              radius={[6, 6, 2, 2]}
              maxBarSize={40}
              isAnimationActive={!reduced}
              animationDuration={800}
              animationEasing="ease-out"
            >
              <LabelList dataKey="value" position="top" content={BarValueLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <ChartDataTable
        caption={tableCaption}
        columns={columnLabels}
        rows={points.map((p) => ({ key: p.iso, label: p.label, value: p.value }))}
      />
    </>
  )
}
