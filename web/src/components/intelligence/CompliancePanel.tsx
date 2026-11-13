import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react'

import {
  getDocumentCompliance,
  rescanDocument,
  reviewComplianceFinding,
  type ComplianceFinding,
  type DetectionSource,
  type RemediationStatus,
  type RiskLevel,
} from '@/api/compliance-pii'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Badge } from '@/components/ui/shadcn/badge'
import { Button } from '@/components/ui/shadcn/button'
import { useAppMutation } from '@/hooks/useAppMutation'
import { formatDateTime, formatNumber, formatRelativeTime } from '@/lib/formatters'
import { refusalMessage } from '@/lib/refusals'
import type { DotTone } from '@/lib/tones'
import { BidiText } from '@/components/shared/BidiText'

interface Props {
  documentId: string
  /** Who may start a scan: the endpoint refuses everyone but the managers (owner, admin, compliance officer). */
  canRescan: boolean
}

// The panel reports its failures itself, once (PF-14): the client's own toast is switched off.
const QUIET = { suppressErrorToast: true }

// The dot beside a finding, and the badge of the scan as a whole.
const RISK_TONE: Record<RiskLevel, DotTone> = {
  critical: 'destructive',
  high: 'chart-5',
  medium: 'chart-4',
  low: 'chart-2',
  none: 'muted',
}
const RISK_DOT: Record<RiskLevel, string> = {
  critical: 'bg-destructive',
  high: 'bg-warning',
  medium: 'bg-warning/60',
  low: 'bg-success',
  none: 'bg-muted-foreground',
}

// Every word is spelled out, so a reader can grep for its key.
const RISK_LABEL: Record<RiskLevel, string> = {
  critical: 'viewer.findings.risk.critical',
  high: 'viewer.findings.risk.high',
  medium: 'viewer.findings.risk.medium',
  low: 'viewer.findings.risk.low',
  none: 'viewer.findings.risk.none',
}
const STATUS_LABEL: Record<RemediationStatus, string> = {
  open: 'viewer.findings.status.open',
  acknowledged: 'viewer.findings.status.acknowledged',
  remediated: 'viewer.findings.status.remediated',
  false_positive: 'viewer.findings.status.false_positive',
}
const SOURCE_LABEL: Record<DetectionSource, string> = {
  ner: 'viewer.findings.source.ner',
  pattern: 'viewer.findings.source.pattern',
  custom: 'viewer.findings.source.custom',
}

/**
 * What the compliance scan found in a document (PII and PHI), and the review of each finding.
 * Drawn for the inspector's column: the summary on top, then one compact row per finding that
 * opens to its sample and the review actions.
 */
export function CompliancePanel({ documentId, canRescan }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const { data, isLoading } = useQuery({
    queryKey: ['compliance', documentId],
    queryFn: () => getDocumentCompliance(documentId),
    refetchInterval: 30_000,
  })

  const review = useAppMutation({
    mutationFn: ({ id, status, note }: { id: string; status: RemediationStatus; note?: string }) =>
      reviewComplianceFinding(documentId, id, status, note, QUIET),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['compliance', documentId] }),
    // A held refusal in the user's language (lib/refusals), else the server's reason, else this.
    onError: (e) => toast.error(refusalMessage(e, t('viewer.findings.review_failed'))),
  })

  const rescan = useAppMutation({
    mutationFn: () => rescanDocument(documentId, QUIET),
    // "Scan" rather than "Rescan": this fires on the first run too, where
    // "Rescan" is misleading.
    onSuccess: () => toast.success(t('viewer.findings.scan_queued')),
    onError: (e) => toast.error(refusalMessage(e, t('viewer.findings.scan_failed'))),
  })

  if (isLoading) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('viewer.findings.loading')}
      </p>
    )
  }
  if (!data?.summary) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-muted-foreground">{t('viewer.findings.none_scanned')}</p>
        {canRescan && (
          <Button size="sm" onClick={() => rescan.mutate()} loading={rescan.isPending} data-testid="compliance-run-scan">
            {t('viewer.findings.run_scan')}
          </Button>
        )}
      </div>
    )
  }

  const s = data.summary
  const findings = data.findings ?? []
  const risk: RiskLevel = s.overall_risk

  const toggle = (id: string) => {
    setExpanded((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="flex flex-col gap-3" data-testid="compliance-panel">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <StatusBadge tone={RISK_TONE[risk]} data-testid="compliance-risk">
          {t(RISK_LABEL[risk])}
        </StatusBadge>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <time dateTime={s.scanned_at} title={formatDateTime(s.scanned_at)}>
            {t('viewer.findings.scanned', { when: formatRelativeTime(s.scanned_at) })}
          </time>
          {canRescan && (
            <Button size="sm" variant="ghost" disabled={rescan.isPending} onClick={() => rescan.mutate()}>
              <RefreshCw aria-hidden />
              {t('viewer.findings.rescan')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <Stat label={t('viewer.findings.stats.pii')} value={s.pii_count} />
        <Stat label={t('viewer.findings.stats.phi')} value={s.phi_count} />
        <Stat label={t('viewer.findings.stats.critical')} value={s.critical_count} />
        <Stat label={t('viewer.findings.stats.high')} value={s.high_count} />
      </div>

      {findings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('viewer.findings.no_findings')}</p>
      ) : (
        <ul className="divide-y divide-border">
          {findings.map((f) => (
            <FindingRow
              key={f.id}
              finding={f}
              expanded={expanded.has(f.id)}
              busy={review.isPending}
              onToggle={() => toggle(f.id)}
              onReview={(status, note) => review.mutate({ id: f.id, status, note })}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function FindingRow({
  finding,
  expanded,
  busy,
  onToggle,
  onReview,
}: {
  finding: ComplianceFinding
  expanded: boolean
  busy: boolean
  onToggle: () => void
  onReview: (status: RemediationStatus, note?: string) => void
}) {
  const { t } = useTranslation('documents')
  const f = finding
  return (
    <li className="py-2 text-sm first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${RISK_DOT[f.risk_level]}`} />
        <span dir="ltr" title={f.entity_type} className="min-w-0 flex-1 truncate text-start font-mono text-xs">
          {f.entity_type}
        </span>
        <span className="tabular-nums text-muted-foreground">{formatNumber(f.occurrence_count)}</span>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={expanded ? t('viewer.findings.collapse') : t('viewer.findings.expand')}
        >
          {expanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        </Button>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 ps-4 text-xs text-muted-foreground">
        <StatusBadge tone={f.remediation_status === 'open' ? 'chart-5' : 'muted'} size="sm">
          {t(STATUS_LABEL[f.remediation_status])}
        </StatusBadge>
        <Badge variant="outline" size="sm" className="uppercase">
          {t(SOURCE_LABEL[f.detection_source])}
        </Badge>
        {f.page_numbers.length > 0 && (
          <span>{t('viewer.findings.pages', { pages: f.page_numbers.map((n) => formatNumber(n)).join(', ') })}</span>
        )}
      </div>
      {expanded && (
        <div className="mt-2 rounded-lg bg-muted px-3 py-2 text-xs">
          <div className="mb-2 font-medium text-muted-foreground">{t('viewer.findings.sample')}</div>
          <div dir="auto" className="font-mono break-words text-foreground">{f.sample_context ? <BidiText text={f.sample_context} /> : '—'}</div>
          {f.remediation_status === 'open' ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onReview('acknowledged')}>
                {t('viewer.findings.acknowledge')}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onReview('remediated')}>
                {t('viewer.findings.remediate')}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReview('false_positive')}>
                {t('viewer.findings.false_positive')}
              </Button>
            </div>
          ) : (
            <div className="mt-2 flex justify-end">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReview('open')}>
                {t('viewer.findings.reopen')}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg bg-muted px-3 py-2">
      <div className="text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{formatNumber(value)}</div>
    </div>
  )
}
