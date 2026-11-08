// The small pieces Text mode is drawn from: the OCR status badge, a labelled switch, the
// message cards, what a result with no pages says, and the layout-skipped notice. Components
// only; `TextModeView.tsx` decides what to show and when.
import { useId, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'

import { rerunOCR, type OCRStatus } from '@/api/ocr'
import { Spinner } from '@/components/ui/Spinner'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/shadcn/button'
import { Switch } from '@/components/ui/shadcn/switch'
import { useAppMutation } from '@/hooks/useAppMutation'
import { cn } from '@/lib/cn'
import { formatRelativeTime } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import type { DotTone } from '@/lib/tones'

// The OCR status badge: its tone and its words.
const STATUS = {
  pending: { tone: 'muted', label: 'viewer.ocr.status.pending' },
  running: { tone: 'chart-5', label: 'viewer.ocr.status.running' },
  completed: { tone: 'chart-2', label: 'viewer.ocr.status.completed' },
  failed: { tone: 'destructive', label: 'viewer.ocr.status.failed' },
  unknown: { tone: 'muted', label: 'viewer.ocr.status.unknown' },
} as const satisfies Record<OCRStatus, { tone: DotTone; label: string }>

// What a result with no pages says in its plain state. Whoever can re-run OCR (`canRerunOcr`: the
// server's role, edit, no legal hold) is told what to do about an empty or failed result, next to
// the re-run control they have; anyone else is only told what happened (QA review X Important 2).
const WAITING = {
  pending: 'viewer.ocr.pending',
  running: 'viewer.ocr.running',
  failed: 'viewer.ocr.failed',
  completed: 'viewer.ocr.empty',
  unknown: 'viewer.ocr.unknown',
} as const satisfies Record<OCRStatus, string>
const WAITING_READONLY = {
  ...WAITING,
  failed: 'viewer.ocr.failed_readonly',
  completed: 'viewer.ocr.empty_readonly',
  unknown: 'viewer.ocr.empty_readonly',
} as const satisfies Record<OCRStatus, string>

export function OcrStatusBadge({ status }: { status: OCRStatus }) {
  const { t } = useTranslation('documents')
  return (
    <StatusBadge tone={STATUS[status].tone} data-testid="ocr-status">
      {t(STATUS[status].label)}
    </StatusBadge>
  )
}

export function Message({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-lg border border-border p-8 text-center text-sm text-muted-foreground', className)}>{children}</div>
}

/**
 * A labelled switch. The label is the whole row, so a disabled switch still carries its reason
 * (`hint`): as the row's tooltip for the pointer, and as the switch's description for a screen
 * reader. The description sits beside the label, not in it, so it stays out of the switch's name.
 */
export function Toggle(p: {
  label: string
  checked: boolean
  onCheckedChange(on: boolean): void
  disabled?: boolean
  hint?: string
  testId?: string
}) {
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <>
      <label htmlFor={id} title={p.hint} className={cn('flex items-center gap-2', p.disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
        <Switch
          id={id}
          checked={p.checked}
          disabled={p.disabled}
          onCheckedChange={p.onCheckedChange}
          aria-describedby={p.hint ? hintId : undefined}
          data-testid={p.testId}
        />{' '}
        {p.label}
      </label>
      {p.hint && <span id={hintId} className="sr-only">{p.hint}</span>}
    </>
  )
}

// What a result with no pages says: the work is stuck, was just re-queued, or is in its plain state.
// `canRerun` is whether the re-run control is there: only then does the text point at it.
export function Waiting({
  status,
  kind,
  startedAt,
  canRerun,
}: {
  status: OCRStatus
  kind: 'stuck' | 'queued' | null
  startedAt?: string
  canRerun: boolean
}) {
  const { t } = useTranslation('documents')
  const when = formatRelativeTime(startedAt)
  if (kind === 'stuck') {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm" data-testid="ocr-stuck">
        <AlertCircle aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div>
          <p className="font-medium">{t('viewer.ocr.stuck_title')}</p>
          <p className="text-muted-foreground">
            {canRerun ? (
              <Trans i18nKey="viewer.ocr.stuck_body" ns="documents" values={{ when, action: t('viewer.ocr.rerun') }} components={{ 1: <strong className="text-foreground" /> }} />
            ) : (
              t('viewer.ocr.stuck_body_readonly', { when })
            )}
          </p>
        </div>
      </div>
    )
  }
  if (kind === 'queued') {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border p-4 text-sm" data-testid="ocr-rerun-queued">
        <Spinner className="h-4 w-4" /> <span>{t('viewer.ocr.queued')}</span>
      </div>
    )
  }
  return (
    <Message>
      {t((canRerun ? WAITING : WAITING_READONLY)[status])}
      {status === 'running' && startedAt && <div className="mt-1 text-xs">{t('viewer.ocr.started', { when })}</div>}
    </Message>
  )
}

/**
 * The notice for a PDF whose OCR took the fast path (it had a clean text layer) and so drew no
 * layout boxes. Whoever can re-run OCR runs the full layout analysis from it; the result replaces
 * the cached OCR, so the boxes appear on their own when it completes. Anyone else, who has no such
 * button, is told only what happened.
 */
export function LayoutSkippedNotice(p: { documentId: string; versionId: string; canRerun: boolean }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const runFullLayout = useAppMutation({
    // Quiet: a failure is reported once, by onError below.
    mutationFn: () => rerunOCR(p.documentId, p.versionId, { forceEngine: 'surya', suppressErrorToast: true }),
    onSuccess: () => {
      notify.success(t('viewer.ocr.layout_queued'))
      void qc.invalidateQueries({ queryKey: ['ocr', p.documentId, p.versionId] })
    },
    onError: () => notify.error(t('viewer.ocr.layout_failed')),
  })
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning-strong"
      data-testid="layout-skipped-notice"
    >
      <span>
        {p.canRerun ? <Trans i18nKey="viewer.ocr.layout_skipped" ns="documents" components={{ 1: <strong /> }} /> : t('viewer.ocr.layout_skipped_readonly')}
      </span>
      {p.canRerun && (
        <Button size="sm" disabled={runFullLayout.isPending} title={t('viewer.ocr.run_layout_hint')} onClick={() => runFullLayout.mutate()}>
          {runFullLayout.isPending ? <Spinner className="h-3 w-3" /> : <RefreshCw aria-hidden />}
          {t('viewer.ocr.run_layout')}
        </Button>
      )}
    </div>
  )
}
