import { useTranslation } from 'react-i18next'

import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { CHART_TYPES } from './chartTypes'
import type { ChartType } from './SaveReportDialog'

/** Table / Bar / Line / Donut for the result. */
export function ChartTypeSwitch({ value, onChange }: { value: ChartType; onChange: (type: ChartType) => void }) {
  const { t } = useTranslation('common')
  return (
    <SegmentedControl
      size="sm"
      aria-label={t('reports.chart_type')}
      value={value}
      onValueChange={onChange}
      options={CHART_TYPES.map(({ type, labelKey, icon }) => ({
        value: type,
        label: t(labelKey),
        icon,
        testId: `chart-${type}`,
      }))}
    />
  )
}
