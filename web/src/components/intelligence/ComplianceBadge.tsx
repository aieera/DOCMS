import { useQuery } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { getDocumentCompliance, type RiskLevel } from '@/api/compliance-pii'
import { Badge } from '@/components/ui/shadcn/badge'
import { isolateLtr } from '@/lib/bidi'

interface Props {
  documentId: string
  /** When true, fetches per-doc compliance. When the parent already
   * has the summary inline (e.g. doc list), pass overall_risk + counts
   * directly to skip the extra request. */
  inline?: { overall_risk: RiskLevel; entity_types_found?: string[] }
}

const VARIANT: Record<RiskLevel, string> = {
  critical: 'disposed',   // red
  high:     'in_review',  // amber
  medium:   'in_review',  // amber
  low:      'active',     // green
  none:     'archived',   // grey (rendered only if forced)
}

// The Compliance tab's own words for a risk (CompliancePanel), so the badge and the tab agree. Each
// key is a literal, for the unused-key guard.
const LABEL: Record<RiskLevel, string> = {
  critical: 'viewer.findings.risk.critical',
  high: 'viewer.findings.risk.high',
  medium: 'viewer.findings.risk.medium',
  low: 'viewer.findings.risk.low',
  none: 'viewer.findings.risk.none',
}

export function ComplianceBadge({ documentId, inline }: Props) {
  const { t } = useTranslation('documents')
  const enabled = !inline
  const { data } = useQuery({
    queryKey: ['compliance', documentId],
    queryFn: () => getDocumentCompliance(documentId),
    enabled,
    refetchInterval: 30_000,
  })

  const risk: RiskLevel = inline?.overall_risk ?? data?.summary?.overall_risk ?? 'none'
  const types = inline?.entity_types_found ?? data?.summary?.entity_types_found ?? []
  if (risk === 'none') return null

  // The kinds are codes (SSN, EMAIL): left to right inside the sentence, whatever its language.
  const tooltip = types.length > 0 ? t('viewer.compliance.badge_contains', { types: isolateLtr(types.slice(0, 5).join(', ')) }) : undefined

  return (
    <Badge variant={VARIANT[risk]} className="gap-1">
      <ShieldAlert aria-hidden="true" className="h-3 w-3" />
      <span title={tooltip}>{t(LABEL[risk])}</span>
    </Badge>
  )
}
