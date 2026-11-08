import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/ui/StatusBadge'
import { lifecycleLabel, LIFECYCLE_TONE, normalizeLifecycleState } from '@/lib/lifecycle'

interface LifecycleBadgeProps {
  state: string | null | undefined
  size?: 'sm' | 'md'
  className?: string
  'data-testid'?: string
}

/**
 * A document's lifecycle state as a StatusBadge: label and tone both come from
 * lib/lifecycle.ts (the one map), never from the legacy `lifecycleVariant`.
 * No state (null, empty, UNSPECIFIED) renders nothing; a state this build does
 * not know renders its sentence-cased name in the muted tone; `legal_hold`
 * swaps the dot for a lock.
 */
export function LifecycleBadge({
  state,
  size,
  className,
  'data-testid': testId = 'lifecycle-badge',
}: LifecycleBadgeProps) {
  // lifecycleLabel() reads the i18n singleton; subscribing here relabels a
  // mounted badge when the language changes.
  useTranslation('common')

  const normalized = normalizeLifecycleState(state)
  if (normalized === null) return null

  return (
    <StatusBadge
      tone={normalized === 'unknown' ? 'muted' : LIFECYCLE_TONE[normalized]}
      icon={normalized === 'legal_hold' ? Lock : undefined}
      size={size}
      className={className}
      data-testid={testId}
      data-state={normalized}
    >
      {lifecycleLabel(state)}
    </StatusBadge>
  )
}
