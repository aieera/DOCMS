import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/cn'

type ResultSummaryProps = {
  /** The caller's pluralised text ("4 workspaces · 6 documents", "Showing 2 of 4"). */
  children: ReactNode
  filtered: boolean
  onClearFilters: () => void
  /** `below` = the line under the toolbar; `inline` = at the toolbar end, after the spacer. */
  placement?: 'below' | 'inline'
  size?: 'md' | 'sm'
  className?: string
  'data-testid'?: string
}

/**
 * The "N results" line of a list page. The text sits in a polite live region so
 * a screen reader hears the count change as filters narrow the list; once
 * filtered it offers a way back. The page should return focus to its search
 * field after "Clear filters".
 */
export function ResultSummary({
  children,
  filtered,
  onClearFilters,
  placement = 'below',
  size = 'md',
  className,
  'data-testid': testId = 'result-summary',
}: ResultSummaryProps) {
  const { t } = useTranslation('common')
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex items-center gap-2 text-muted-foreground',
        size === 'sm' ? 'text-xs' : 'text-sm',
        placement === 'inline' && 'shrink-0 whitespace-nowrap',
        className,
      )}
    >
      <span aria-live="polite">{children}</span>
      {filtered && (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onClearFilters}
            className={cn(
              'rounded-sm text-sm font-medium text-foreground underline underline-offset-4',
              'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
            )}
          >
            {t('filters.clear')}
          </button>
        </>
      )}
    </div>
  )
}
