// One row of the redaction queue (RedactionReviewPanel): the entity type and value, the page, the
// status, and the review actions. Split from the panel to keep each file under 300 lines.
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RotateCcw, X } from 'lucide-react'

import type { RedactionAction, RedactionCandidate, RedactionStatus } from '@/api/redaction'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/shadcn/button'
import { formatNumber } from '@/lib/formatters'
import type { DotTone } from '@/lib/tones'
import { BidiText } from '@/components/shared/BidiText'

const STATE_LABEL: Record<RedactionStatus, string> = {
  pending: 'viewer.redaction.queue.state.pending',
  approved: 'viewer.redaction.queue.state.approved',
  rejected: 'viewer.redaction.queue.state.rejected',
  applied: 'viewer.redaction.queue.state.applied',
}
const STATE_TONE: Record<RedactionStatus, DotTone> = {
  pending: 'chart-5',
  approved: 'destructive',
  rejected: 'muted',
  applied: 'chart-2',
}

export function CandidateRow({
  candidate: c,
  busy,
  blockedBy,
  onAction,
}: {
  candidate: RedactionCandidate
  busy: boolean
  /** The id of the text saying why reviews wait (B-M1): the buttons hold and are described by it. */
  blockedBy?: string
  onAction: (action: RedactionAction) => void
}) {
  const { t } = useTranslation('documents')
  return (
    <li className="py-2 text-sm first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        <span dir="ltr" title={c.entity_type} className="max-w-[40%] shrink-0 truncate font-mono text-[11px] text-muted-foreground uppercase">
          {c.entity_type}
        </span>
        <span dir="auto" title={c.entity_value} className="min-w-0 flex-1 truncate text-start font-mono text-xs">
          <BidiText text={c.entity_value} />
        </span>
        {c.page_number != null && (
          <span className="shrink-0 text-xs text-muted-foreground" title={t('viewer.redaction.queue.page_title')}>
            {t('viewer.redaction.queue.page', { page: formatNumber(c.page_number) })}
          </span>
        )}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <StatusBadge tone={STATE_TONE[c.status]} size="sm">
          {t(STATE_LABEL[c.status])}
        </StatusBadge>
        <span className="flex-1" />
        {c.status === 'pending' && (
          <>
            <RowButton busy={busy} blockedBy={blockedBy} variant="outline" label={t('viewer.redaction.queue.approve')} onClick={() => onAction('approve')}>
              <Check aria-hidden="true" />
            </RowButton>
            <RowButton busy={busy} blockedBy={blockedBy} variant="ghost" label={t('viewer.redaction.queue.reject')} onClick={() => onAction('reject')}>
              <X aria-hidden="true" />
            </RowButton>
          </>
        )}
        {(c.status === 'approved' || c.status === 'rejected') && (
          <RowButton busy={busy} blockedBy={blockedBy} variant="ghost" label={t('viewer.redaction.queue.unreject')} onClick={() => onAction('unreject')}>
            <RotateCcw aria-hidden="true" />
          </RowButton>
        )}
      </div>
    </li>
  )
}

// A review button: `aria-disabled` while a review runs, so the button just pressed keeps focus
// (PF-13), and while reviews wait (`blockedBy`, described by the reason); the panel's in-flight
// guard drops a second click. The label is also its name, which journey 36 reads
// (`getByLabel('Approve')`).
function RowButton({
  busy,
  blockedBy,
  variant,
  label,
  onClick,
  children,
}: {
  busy: boolean
  blockedBy?: string
  variant: 'outline' | 'ghost'
  label: string
  onClick(): void
  children: ReactNode
}) {
  const held = busy || Boolean(blockedBy)
  return (
    <Button
      size="sm"
      variant={variant}
      aria-label={label}
      aria-disabled={held || undefined}
      aria-describedby={blockedBy}
      className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      onClick={() => {
        if (!held) onClick()
      }}
    >
      {children}
      {label}
    </Button>
  )
}
