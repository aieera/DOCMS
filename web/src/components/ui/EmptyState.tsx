import type { ReactNode } from 'react'
import { Button } from './shadcn/button'
import { cn } from '@/lib/cn'

interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  actionLabel?: string
  onAction?: () => void
  // Optional ReactNode action slot for callers that need anything
  // beyond a single label+onClick (link buttons, multi-button rows).
  // Takes precedence over actionLabel/onAction when provided.
  action?: ReactNode
  /** `md` is the page default; `lg` for a whole-page empty; `sm` is compact and draws no icon tile. */
  size?: 'sm' | 'md' | 'lg'
  /** `dashed` is the card frame; `plain` has none (inside tables, panes, the Files list). */
  variant?: 'dashed' | 'plain'
  /** The title's heading level, so the page outline stays in order (1 for a whole-page state in a bare shell). */
  headingLevel?: 1 | 2 | 3 | 4
  className?: string
  'data-testid'?: string
}

const SIZE: Record<NonNullable<EmptyStateProps['size']>, string> = {
  sm: 'gap-3 py-12',
  md: 'gap-3 py-14',
  lg: 'gap-3.5 py-16',
}

// `sm` has no tile. The `[&_svg]` selectors out-specify the h-6/h-8/h-12 classes
// the existing callers put on their icons, so every tile shows a 20px glyph.
const TILE_BASE =
  'flex items-center justify-center bg-muted text-foreground [&_svg]:h-5 [&_svg]:w-5'
const TILE: Record<'md' | 'lg', string> = {
  md: 'h-10 w-10 rounded-[10px]',
  // rounded-xl is 14px in this project (--radius-xl); the 48px tile wants 12px.
  lg: 'h-12 w-12 rounded-[12px]',
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  action,
  size = 'md',
  variant = 'dashed',
  headingLevel = 3,
  className,
  'data-testid': testId = 'empty-state',
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex flex-col items-center justify-center px-6 text-center',
        SIZE[size],
        variant === 'dashed' && 'rounded-[14px] border border-dashed border-border bg-card',
        className,
      )}
    >
      {icon && size !== 'sm' && <div className={cn(TILE_BASE, TILE[size])}>{icon}</div>}
      {/* One block, so the root gap sits between tile, text and action and the text is 4px under the title. */}
      <div className="flex flex-col items-center">
        <Heading className="text-base font-semibold text-foreground">{title}</Heading>
        {description && <p className="mt-1 max-w-[420px] text-sm text-muted-foreground">{description}</p>}
      </div>
      {(action ?? (actionLabel && onAction)) && (
        <div>{action ?? <Button onClick={onAction}>{actionLabel}</Button>}</div>
      )}
    </div>
  )
}
