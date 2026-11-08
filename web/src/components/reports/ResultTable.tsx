import { useTranslation } from 'react-i18next'

import type { QueryResult } from '@/api/analytics'
import { formatCell } from '@/lib/reportFormat'
import { formatFileSize, formatNumber } from '@/lib/formatters'
import { cn } from '@/lib/cn'
import { tableRows } from './chartData'
import { fieldLabel, formatDimensionValue } from './fields'
import { isBytesMeasure } from './measures'

/**
 * The result table: the chart's accessibility twin, always rendered. Columns are dimensions first,
 * then measures (the QueryResult contract), so `j < dimCount` identifies a dimension. Headers and
 * grouping values are named for people (QA #11); a time dimension runs in time order.
 */
export function ResultTable({ result, dimCount, dataset }: { result: QueryResult; dimCount: number; dataset: string }) {
  const { t } = useTranslation('common')
  const rows = tableRows(result, dimCount)
  return (
    <>
      <div className="overflow-x-auto border-t border-border">
        <table className="w-full text-sm" data-testid="result-table">
          <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground rtl:normal-case rtl:tracking-normal">
            <tr>
              {result.columns.map((c, i) => (
                <th key={c} className={cn('px-4 py-2 font-medium', i < dimCount ? 'text-start' : 'text-end')}>
                  {fieldLabel(String(c), t, dataset)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, i) => (
              <tr key={i} className="hover:bg-muted/30">
                {row.map((v, j) => (
                  <td
                    key={j}
                    dir={j < dimCount ? 'auto' : undefined}
                    className={cn('px-4 py-1.5', j >= dimCount && 'text-end tabular-nums text-muted-foreground')}
                  >
                    {j < dimCount
                      ? formatDimensionValue(String(result.columns[j]), v)
                      : typeof v === 'number'
                        ? (isBytesMeasure(String(result.columns[j])) ? formatFileSize(v) : formatNumber(v))
                        : formatCell(v, false)}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="px-4 py-6 text-center text-muted-foreground" colSpan={result.columns.length}>
                  {t('reports.no_rows')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {t('reports.rows', { count: rows.length })}
      </p>
    </>
  )
}
