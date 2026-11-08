// ADR 0115 — surfaces a failed/partial intelligence pipeline on the
// document detail page. Without this, a dropped OCR/classify/embed job
// leaves every tab empty with no explanation or recovery path.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { readErrorMessage } from '@/api/client'
import { getProcessingStatus, reprocessDocument, type ProcessingStage } from '@/api/processing'
import { Card } from '@/components/ui/card'
import { notify } from '@/lib/notify'

// The stages and the failure reasons of the ADR 0115 taxonomy, in words. Each key is a literal, for
// the unused-key guard; a stage the taxonomy gains later shows by its own name, a reason by "unknown".
const STAGE: Record<string, string> = {
  upload: 'viewer.processing.stage.upload',
  virus_scan: 'viewer.processing.stage.virus_scan',
  ocr: 'viewer.processing.stage.ocr',
  ocr_quality: 'viewer.processing.stage.ocr_quality',
  classify: 'viewer.processing.stage.classify',
  ner: 'viewer.processing.stage.ner',
  embed: 'viewer.processing.stage.embed',
  lang_detect: 'viewer.processing.stage.lang_detect',
  route_suggest: 'viewer.processing.stage.route_suggest',
  extract: 'viewer.processing.stage.extract',
}
const REASON: Record<string, string> = {
  unsupported_mime: 'viewer.processing.reason.unsupported_mime',
  file_corrupted: 'viewer.processing.reason.file_corrupted',
  dependency_unavailable: 'viewer.processing.reason.dependency_unavailable',
  dependency_quota: 'viewer.processing.reason.dependency_quota',
  timeout: 'viewer.processing.reason.timeout',
  decrypt_failed: 'viewer.processing.reason.decrypt_failed',
  event_publish_failed: 'viewer.processing.reason.event_publish_failed',
  worker_crash: 'viewer.processing.reason.worker_crash',
  policy_denied: 'viewer.processing.reason.policy_denied',
}

// The banner reports a failed Retry itself (the server's reason, else its own words), so the
// client's toast would be a second one.
const QUIET = { suppressErrorToast: true }

export function ProcessingFailureBanner({
  documentId,
  canRetry,
}: {
  documentId: string
  // Reprocess is role-gated server-side (owner|admin|compliance_officer);
  // mirror it client-side so members see the explanation but not a button
  // that would 403.
  canRetry: boolean
}) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['processing', documentId],
    queryFn: () => getProcessingStatus(documentId),
    // Poll while running so the banner clears itself once a retry finishes.
    refetchInterval: (q) =>
      q.state.data?.status === 'running' ? 4000 : false,
  })

  const retry = useMutation({
    mutationFn: () => reprocessDocument(documentId, QUIET),
    onSuccess: () => {
      notify.success(t('viewer.processing.retry_started'))
      void qc.invalidateQueries({ queryKey: ['processing', documentId] })
    },
    onError: (e) => notify.error(readErrorMessage(e) ?? t('viewer.processing.retry_failed')),
  })

  if (!data || (data.status !== 'failed' && data.status !== 'partial')) return null

  const failed = data.stages.filter((s) => s.status === 'failed')
  const stageName = (stage: string) => (STAGE[stage] ? t(STAGE[stage]) : stage.replace(/_/g, ' '))
  const reason = (r?: string) => t((r && REASON[r]) || 'viewer.processing.reason.unknown')

  return (
    <Card
      className="flex flex-wrap items-start justify-between gap-3 border-destructive/40 bg-destructive/5 p-4"
      data-testid="processing-failure-banner"
    >
      <div className="flex items-start gap-2">
        <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <div className="space-y-1">
          <p className="text-sm font-medium text-destructive">
            {data.status === 'partial' ? t('viewer.processing.partial_title') : t('viewer.processing.failed_title')}
          </p>
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {failed.length === 0 && <li>{t('viewer.processing.incomplete')}</li>}
            {failed.map((s: ProcessingStage) => (
              <li key={s.stage}>
                <span className="font-medium">{stageName(s.stage)}</span>
                {' — '}
                {reason(s.failure_reason)}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {canRetry && (
        <button
          type="button"
          onClick={() => retry.mutate()}
          disabled={retry.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-background px-3 py-1.5 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
          data-testid="reprocess-button"
        >
          <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${retry.isPending ? 'animate-spin' : ''}`} />
          {retry.isPending ? t('viewer.processing.retrying') : t('common:actions.retry')}
        </button>
      )}
    </Card>
  )
}
