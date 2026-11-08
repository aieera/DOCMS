import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/shadcn/button'
import { cn } from '@/lib/cn'

export interface SelectionBarProps {
  count: number
  /** Replaces the default "N selected" text; it also names the region. */
  label?: string
  onClear: () => void
  /** The caller's sm actions: outline buttons first, the destructive one last. */
  children: ReactNode
  className?: string
  'data-testid'?: string
}

/**
 * The bar that replaces a list page's toolbar row while something is selected.
 * A region named by its count, which sits in a polite live region so a screen
 * reader hears it change; "Clear" comes first, then the caller's actions. On
 * Clear the page moves focus to the table's select-all checkbox.
 */
export function SelectionBar({
  count,
  label,
  onClear,
  children,
  className,
  'data-testid': testId = 'selection-bar',
}: SelectionBarProps) {
  const { t } = useTranslation('common')
  const labelId = useId()
  return (
    <div
      role="region"
      aria-labelledby={labelId}
      data-testid={testId}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-[10px] border bg-card py-1.5 pe-1.5 ps-4 shadow-xs',
        className,
      )}
    >
      <span id={labelId} aria-live="polite" className="flex-1 text-sm font-medium tabular-nums">
        {label ?? t('selection.count', { count })}
      </span>
      <Button type="button" variant="ghost" size="sm" onClick={onClear}>
        {t('selection.clear')}
      </Button>
      {children}
    </div>
  )
}
