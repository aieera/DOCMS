import { BarChart3, LineChart as LineChartIcon, PieChart as PieChartIcon, Table2 } from 'lucide-react'

import type { ChartType } from './SaveReportDialog'

// labelKey, not label: this is a module constant evaluated once at
// import, so a translated literal would freeze the first locale loaded.
export const CHART_TYPES: Array<{ type: ChartType; labelKey: string; icon: typeof Table2 }> = [
  { type: 'table', labelKey: 'reports.chart_table', icon: Table2 },
  { type: 'bar', labelKey: 'reports.chart_bar', icon: BarChart3 },
  { type: 'line', labelKey: 'reports.chart_line', icon: LineChartIcon },
  { type: 'pie', labelKey: 'reports.chart_pie', icon: PieChartIcon },
]
