import { Lock } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/ui/StatusBadge'
import { wormDay } from '@/lib/worm'

/**
 * A WORM lock as a StatusBadge: a lock and the day it ends, in the tone and shape of a legal hold's
 * LifecycleBadge. The tooltip says what the lock refuses.
 */
export function WormBadge({ until, size, className }: { until: string; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useTranslation('documents')
  const date = wormDay(until)
  return (
    <StatusBadge tone="foreground" icon={Lock} size={size} className={className} title={t('viewer.records.worm_tip', { date })} data-testid="worm-badge">
      {t('viewer.records.worm_until', { date })}
    </StatusBadge>
  )
}
