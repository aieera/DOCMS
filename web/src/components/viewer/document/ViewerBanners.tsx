// Page state that has to be seen, full width directly under the viewer's header (SP1 §9.5 pattern
// 4), in this order: legal hold, WORM lock, processing failure, OCR failure, no content, in review with
// nobody asked, route suggestion. Each one hides itself when there is nothing to say.
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Lock, type LucideIcon } from 'lucide-react'

import { transitionLifecycle } from '@/api/documents'
import { getOCR } from '@/api/ocr'
import { getDocumentWorkflow } from '@/api/workflows'
import { ProcessingFailureBanner } from '@/components/documents/ProcessingFailureBanner'
import { useWormUntil } from '@/components/records/useIntegrity'
import { RerunOcrButton } from '@/components/intelligence/RerunOcrButton'
import { RouteSuggestionBanner } from '@/components/intelligence/RouteSuggestionBanner'
import { Button } from '@/components/ui/shadcn/button'
import { useAppMutation } from '@/hooks/useAppMutation'
import { cn } from '@/lib/cn'
import { normalizeLifecycleState } from '@/lib/lifecycle'
import { notify } from '@/lib/notify'
import { wormDay } from '@/lib/worm'

import { canRerunOcr, useViewer } from './ViewerContext'
import { lifecycleErrorMessage } from './submitState'

export function ViewerBanners() {
  const { t } = useTranslation('documents')
  const viewer = useViewer()
  const { documentId, versionId, onHold, caps } = viewer
  const canRerun = canRerunOcr(viewer)
  const wormUntil = useWormUntil(documentId)

  return (
    <div className="flex flex-col" data-testid="viewer-banners">
      {/* Says why Move, Copy, Delete and Submit are unavailable. */}
      {onHold && (
        <Banner tone="warning" icon={Lock} title={t('viewer.banner.hold_title')} data-testid="legal-hold-banner">
          {t('viewer.banner.hold_body')}
        </Banner>
      )}
      {/* Says why new versions, restores and Delete are refused, and until when. */}
      {wormUntil && (
        <Banner tone="warning" icon={Lock} title={t('viewer.banner.worm_title', { date: wormDay(wormUntil) })} data-testid="worm-banner">
          {t('viewer.banner.worm_body')}
        </Banner>
      )}
      {/* ADR 0115: a dropped intelligence stage, with Retry for whoever the server lets reprocess:
          the OCR re-run's gate (role, edit, no hold). */}
      {versionId && (
        <Slot>
          <ProcessingFailureBanner documentId={documentId} canRetry={canRerun} />
        </Slot>
      )}
      {versionId && <OcrFailureBanner documentId={documentId} versionId={versionId} canRerun={canRerun} />}
      {/* A record with no file yet. The way to upload is on the canvas (deviation 9), so this only
          says so. A note or wiki page has its editor there instead, which is its content. */}
      {!versionId && caps.canvas !== 'editor' && (
        <Banner tone="warning" icon={AlertCircle} title={t('viewer.banner.no_content_title')} data-testid="no-content-banner">
          {t('viewer.banner.no_content_body')}
        </Banner>
      )}
      <InReviewNoRunBanner />
      {/* ADR 0053: shows only while smart routing has a pending suggestion for this document. */}
      <Slot>
        <RouteSuggestionBanner documentId={documentId} />
      </Slot>
    </div>
  )
}

// The OCR status is the text mode's query (same key), so the two share one request. Failed only:
// pending, running and done say nothing here. The re-run, and the words that explain it, are for
// those who may use it (`canRerunOcr`: the role, edit, no legal hold); anyone else reads only that
// extraction did not complete.
function OcrFailureBanner({ documentId, versionId, canRerun }: { documentId: string; versionId: string; canRerun: boolean }) {
  const { t } = useTranslation('documents')
  const { data } = useQuery({
    queryKey: ['ocr', documentId, versionId],
    queryFn: () => getOCR(documentId, versionId),
  })
  if (data?.status !== 'failed') return null
  return (
    <Banner
      tone="destructive"
      icon={AlertCircle}
      title={t('viewer.banner.ocr_title')}
      data-testid="ocr-failure-banner"
      action={
        <RerunOcrButton
          documentId={documentId}
          versionId={versionId}
          canRerun={canRerun}
          variant="outline"
          size="default"
          label={t('viewer.ocr.rerun')}
          successMessage={t('viewer.ocr.rerun_done')}
          testId="ocr-failure-rerun"
        />
      }
    >
      {t(canRerun ? 'viewer.banner.ocr_body' : 'viewer.banner.ocr_body_readonly')}
    </Banner>
  )
}

// What the audit trail shows for a withdrawal. The state machine's way out of review is `reject`,
// which needs a reason; this says it was the submitter, not an approver.
const WITHDRAW_REASON = 'Withdrawn by the submitter'

// In review, nothing running: nobody has been asked, and nobody will be (submitted through the API,
// a workflow that did not start or was cancelled, or a document from before a workflow was
// required). The way forward is a workflow, the way back is Draft. The Workflow tab's query (same
// key), so the two share one request; while a run is live there is nothing to say, and Recall and
// Cancel are on that tab.
function InReviewNoRunBanner() {
  const { t } = useTranslation('documents')
  const { documentId, doc, canEdit, onHold, showTab } = useViewer()
  const qc = useQueryClient()
  const inReview = normalizeLifecycleState(doc.lifecycle_state) === 'in_review'
  const offered = inReview && canEdit && !onHold
  const run = useQuery({
    queryKey: ['workflow-instance', documentId],
    queryFn: () => getDocumentWorkflow(documentId),
    enabled: offered,
  })
  const withdraw = useAppMutation({
    mutationFn: () => transitionLifecycle(documentId, 'reject', WITHDRAW_REASON, { suppressErrorToast: true }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['document', documentId] })
      void qc.invalidateQueries({ queryKey: ['gql', 'document-detail', documentId] })
      void qc.invalidateQueries({ queryKey: ['workflow-instance', documentId] })
    },
    onError: (e) => notify.error(lifecycleErrorMessage(e, t('viewer.banner.withdraw_failed'))),
  })
  const status = run.data?.instance.status
  if (!offered || !run.isSuccess || status === 'running' || status === 'pending') return null
  return (
    <Banner
      tone="warning"
      icon={AlertCircle}
      title={t('viewer.banner.no_run_title')}
      data-testid="in-review-no-run-banner"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => showTab('workflow')}>
            {t('viewer.banner.no_run_start')}
          </Button>
          <Button type="button" variant="ghost" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>
            {t('viewer.banner.no_run_withdraw')}
          </Button>
        </div>
      }
    >
      {t('viewer.banner.no_run_body')}
    </Banner>
  )
}

const TONE = {
  warning: { strip: 'bg-warning/10', icon: 'text-warning-strong' },
  destructive: { strip: 'bg-destructive/5', icon: 'text-destructive' },
} as const

function Banner({
  tone,
  icon: Icon,
  title,
  action,
  children,
  'data-testid': testId,
}: {
  tone: keyof typeof TONE
  icon: LucideIcon
  title: string
  action?: ReactNode
  children: ReactNode
  'data-testid': string
}) {
  return (
    <div className={cn('flex flex-wrap items-start gap-3 border-b px-4 py-2.5', TONE[tone].strip)} data-testid={testId}>
      <Icon aria-hidden="true" className={cn('mt-0.5 h-4 w-4 shrink-0', TONE[tone].icon)} />
      <div className="min-w-0 flex-[1_1_240px] text-sm">
        <p className="font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-muted-foreground">{children}</p>
      </div>
      {action}
    </div>
  )
}

// A banner component that draws its own card and hides itself: given the strip's padding and rule
// only while it shows something (`empty:hidden`), so a silent one leaves no gap.
function Slot({ children }: { children: ReactNode }) {
  return <div className="border-b px-4 py-2.5 empty:hidden">{children}</div>
}
