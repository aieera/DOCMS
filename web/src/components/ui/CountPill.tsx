import { Badge } from '@/components/ui/shadcn/badge'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/formatters'

interface CountPillProps {
  count: number
  /** `inline` is a muted figure beside a label; `badge` is the filled count pill. */
  variant?: 'inline' | 'badge'
  /** Badge only: counts above this show as `max+`. */
  max?: number
  className?: string
  'data-testid'?: string
}

/**
 * A count beside a label (segments, tabs, sub-navigation) or on an icon button.
 * Always aria-hidden: the owner puts the number in its own accessible name.
 */
export function CountPill({
  count,
  variant = 'inline',
  max = 99,
  className,
  'data-testid': testId = 'count-pill',
}: CountPillProps) {
  if (variant === 'badge') {
    return (
      <Badge
        variant="count"
        aria-hidden="true"
        className={cn('tabular-nums', className)}
        data-testid={testId}
      >
        {count > max ? `${formatNumber(max)}+` : formatNumber(count)}
      </Badge>
    )
  }
  return (
    <span
      aria-hidden="true"
      className={cn('text-xs font-normal tabular-nums text-muted-foreground', className)}
      data-testid={testId}
    >
      {formatNumber(count)}
    </span>
  )
}
