import { type ReactNode } from 'react'
import { type LucideIcon } from 'lucide-react'

import { Badge, type BadgeProps } from '@/components/ui/shadcn/badge'
import { toneVar, type DotTone } from '@/lib/tones'

// The rest of a span's attributes (aria-*, title, data-*) pass through to the
// Badge, so a domain wrapper such as LifecycleBadge can stamp its own data-state.
interface StatusBadgeProps extends Omit<BadgeProps, 'variant' | 'size' | 'children'> {
  tone: DotTone
  children: ReactNode
  size?: 'sm' | 'md'
  /** Drawn at 12px in the tone colour instead of the dot. */
  icon?: LucideIcon
  'data-testid'?: string
}

/**
 * An outline Badge led by a 6px dot in the tone colour (or a 12px icon). The
 * text carries the meaning; the dot and icon are decoration, so colour never
 * does alone. Tone maps live with their domain (lib/lifecycle.ts for document
 * states).
 */
export function StatusBadge({
  tone,
  children,
  size,
  icon: Icon,
  className,
  'data-testid': testId = 'status-badge',
  ...rest
}: StatusBadgeProps) {
  return (
    <Badge {...rest} variant="outline" size={size} className={className} data-testid={testId}>
      {Icon ? (
        <Icon aria-hidden="true" className="h-3 w-3 shrink-0" style={{ color: toneVar(tone) }} />
      ) : (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: toneVar(tone) }}
        />
      )}
      {children}
    </Badge>
  )
}
