import { LayoutGrid, List } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { SegmentedControl, type SegmentOption } from '@/components/ui/SegmentedControl'

export type ViewMode = 'grid' | 'list'

interface ViewModeToggleProps {
  value: ViewMode
  onChange: (mode: ViewMode) => void
  className?: string
  /** Replaces "Grid view" / "List view", e.g. Tiles / Details. */
  labels?: { grid: string; list: string }
  size?: 'md' | 'sm'
  order?: 'grid-first' | 'list-first'
  'data-testid'?: string
}

// Two icon-only buttons, the current mode pressed: a SegmentedControl, so it
// reads as a switch between two views rather than a button that flips.
export function ViewModeToggle({
  value,
  onChange,
  className,
  labels,
  size = 'md',
  order = 'grid-first',
  'data-testid': testId = 'view-mode-toggle',
}: ViewModeToggleProps) {
  const { t } = useTranslation('common')
  const grid: SegmentOption<ViewMode> = {
    value: 'grid',
    label: labels?.grid ?? t('actions.view_grid'),
    icon: LayoutGrid,
    iconOnly: true,
  }
  const list: SegmentOption<ViewMode> = {
    value: 'list',
    label: labels?.list ?? t('actions.view_list'),
    icon: List,
    iconOnly: true,
  }
  return (
    <SegmentedControl<ViewMode>
      aria-label={t('actions.view_mode')}
      value={value}
      onValueChange={onChange}
      options={order === 'list-first' ? [list, grid] : [grid, list]}
      size={size}
      className={className}
      data-testid={testId}
    />
  )
}
