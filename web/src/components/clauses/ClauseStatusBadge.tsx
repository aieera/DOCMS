import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/ui/StatusBadge'
import { CLAUSE_STATUS_TONE, type ClauseStatus } from './clauseStatus'

// Whole key strings, never a template: the unused-key guard greps for each key as a literal.
const LABEL_KEY: Record<ClauseStatus, string> = {
  approved: 'clauses.status.approved',
  draft: 'clauses.status.draft',
}

interface ClauseStatusBadgeProps {
  status: ClauseStatus
  size?: 'sm' | 'md'
  className?: string
}

/** A clause's status as a StatusBadge: the label is `clauses.status.<status>`, the dot comes from CLAUSE_STATUS_TONE. */
export function ClauseStatusBadge({ status, size, className }: ClauseStatusBadgeProps) {
  const { t } = useTranslation('common')
  return (
    <StatusBadge tone={CLAUSE_STATUS_TONE[status]} size={size} className={className} data-state={status}>
      {t(LABEL_KEY[status])}
    </StatusBadge>
  )
}
