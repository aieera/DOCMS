import type { QueryResult } from '@/api/analytics'
import { formatDimensionValue } from './fields'
import { chronologicalSeries, timeGrain } from './timeBuckets'

export type PlottedChart = 'bar' | 'line' | 'pie'

export interface ChartPoint { name: string; value: number }

// The analytics service returns at most this many rows when the query sets no limit
// (pkg/analytics/registry.go DefaultLimit). A result that long may have been cut.
const DEFAULT_ROW_LIMIT = 100

/** The single time dimension a result is grouped by, if that is what it is grouped by. */
function soleTimeDimension(result: QueryResult, dimCount: number) {
  const grain = dimCount === 1 ? timeGrain(String(result.columns[0])) : null
  return grain ? { dimension: String(result.columns[0]), grain } : null
}

/**
 * What the chart plots (QA #11). Over a single time dimension the points run in time order with
 * every empty bucket between the first and the last at 0 (a line joined distant months straight
 * over the empty ones); a donut leaves those zeros out. Otherwise bars and donuts are sorted by
 * size, and a line keeps the service's order. Values are named for people ("Sep 2026", "PDF").
 */
export function chartPoints(result: QueryResult, dimCount: number, chart: PlottedChart): ChartPoint[] {
  const time = soleTimeDimension(result, dimCount)
  if (time) {
    const series = chronologicalSeries(
      result.rows.map((row) => ({ key: String(row[0] ?? ''), value: Number(row[1] ?? 0) })),
      time.grain,
      { truncated: result.rows.length >= DEFAULT_ROW_LIMIT },
    ).map((p) => ({ name: formatDimensionValue(time.dimension, p.key), value: p.value }))
    return chart === 'pie' ? series.filter((p) => p.value > 0).sort((a, b) => b.value - a.value) : series
  }
  const dims = result.columns.slice(0, dimCount).map(String)
  const points = result.rows.map((row) => ({
    name: dims.map((d, i) => formatDimensionValue(d, row[i])).join(' · '),
    value: Number(row[dimCount] ?? 0),
  }))
  return chart === 'line' ? points : [...points].sort((a, b) => b.value - a.value)
}

/** The result table's rows: in time order over a single time dimension, else as the service sent them. */
export function tableRows(result: QueryResult, dimCount: number): unknown[][] {
  if (!soleTimeDimension(result, dimCount)) return result.rows
  // Bucket keys are YYYY-MM / YYYY-MM-DD, so their text order is their time order.
  return [...result.rows].sort((a, b) => String(a[0] ?? '').localeCompare(String(b[0] ?? '')))
}
