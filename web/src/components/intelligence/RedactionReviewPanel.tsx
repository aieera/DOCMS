// Redaction review (ADR 0079 / blueprint §6.7), the queue of Redaction mode in the inspector's
// Compliance tab (spec 7.5). A reviewer walks through every span the NER pipeline flagged,
// approves or rejects it, and "Apply {n} approved" burns the approved spans into a new version;
// more than 50 at once needs an administrator's confirmation (the API's `force_admin_approve`).
//
// Drawn for the 348px column. `applyBlockedReason` locks Apply with a reason (a hold, a record, a
// WORM lock, or the drawn-region burn: BB-405), `reviewBlockedReason` holds the review buttons
// (the queue's own burn: B-M1), `reserveBurn` takes the viewer's one burn as the request goes out
// (refused: nothing is sent; settled with the outcome). One toast per failure (PF-14), a held
// refusal in the user's language (lib/refusals). The counts and every Apply rule read the whole
// queue, not the filtered list (fix round 1, I4), up to 500 candidates; past that the approved
// count is an at-least figure and the >50 confirmation is always asked (B-M2).
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Play, RotateCcw } from 'lucide-react'

import {
  applyRedaction,
  listRedactionCandidates,
  reviewRedactionCandidate,
  type RedactionAction,
  type RedactionCandidate,
  type RedactionStatus,
} from '@/api/redaction'
import { allCandidatesQuery, CANDIDATE_LIMIT } from '@/components/viewer/document/redactionCandidates'
import { Button } from '@/components/ui/shadcn/button'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { LabeledSelect } from '@/components/ui/shadcn/select'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolateCount } from '@/lib/bidi'
import { formatNumber } from '@/lib/formatters'
import { notify } from '@/lib/notify'
import { redactionErrorMessage, refusalMessage } from '@/lib/refusals'

import { CandidateRow } from './RedactionCandidateRow'

const BULK_APPLY_THRESHOLD = 50

interface Props {
  documentId: string
  versionId?: string
  /** Owner, admin or compliance officer: may confirm a bulk apply over the threshold. */
  isAdminCaller: boolean
  /** Apply cannot run now, and why (it stays focusable and says so); `false`: not yet, no reason to give. */
  applyBlockedReason?: string | false
  /** The review buttons cannot act now, and why (they stay focusable and say so). */
  reviewBlockedReason?: string
  /**
   * Takes the viewer's burn lock for a request from `versionId` about to be sent. Null when another
   * burn holds it: the request is not sent. Otherwise a function the panel calls with the outcome
   * (true on 202, false on failure). Required: there is no Apply without the lock (B-M7).
   */
  reserveBurn: (versionId: string) => ((queued: boolean) => void) | null
}

// Radix Select reserves the empty string, so "every status" is this sentinel in the UI.
const ALL = '__all__'
type Filter = typeof ALL | RedactionStatus

// Every key is written out, so the unused-key check can read it.
const FILTER_LABEL: Record<Filter, string> = {
  [ALL]: 'viewer.redaction.queue.filter.all',
  pending: 'viewer.redaction.queue.filter.pending',
  approved: 'viewer.redaction.queue.filter.approved',
  rejected: 'viewer.redaction.queue.filter.rejected',
  applied: 'viewer.redaction.queue.filter.applied',
}
const QUIET = { suppressErrorToast: true }

export function RedactionReviewPanel({
  documentId,
  versionId,
  isAdminCaller,
  applyBlockedReason,
  reviewBlockedReason,
  reserveBurn,
}: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const reasonId = useId()
  const reviewReasonId = useId()
  const [statusFilter, setStatusFilter] = useState<Filter>('pending')
  const [typeFilter, setTypeFilter] = useState('')
  const [confirming, setConfirming] = useState(false)
  // A double click must queue one burn (or one review): the pending state reaches the button a
  // render late.
  const inFlight = useRef(false)
  // The settle function of the lock the request in flight holds.
  const settle = useRef<((queued: boolean) => void) | null>(null)
  // The reason Apply is blocked as of the last render, read at send time: a hold, record or WORM
  // state that arrives while the administrator's confirmation is open must still stop the send.
  const blockedNow = useRef<string | false | undefined>(applyBlockedReason)
  useLayoutEffect(() => {
    blockedNow.current = applyBlockedReason
  })
  const reviewing = useRef(false)

  const candidatesQ = useQuery({
    queryKey: ['redaction-candidates', documentId, versionId, statusFilter, typeFilter],
    queryFn: () =>
      listRedactionCandidates(
        documentId,
        { version_id: versionId, status: statusFilter === ALL ? undefined : statusFilter, type: typeFilter || undefined, limit: CANDIDATE_LIMIT },
        // The list shows its own failure below.
        QUIET,
      ),
    enabled: Boolean(versionId),
    refetchInterval: 15_000,
  })
  // The whole queue (the overlay's key): the counts and the Apply rules.
  const allQ = useQuery(allCandidatesQuery(documentId, versionId, true))

  const review = useAppMutation({
    mutationFn: ({ id, action }: { id: string; action: RedactionAction }) =>
      reviewRedactionCandidate(documentId, id, action, undefined, QUIET),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['redaction-candidates', documentId] }),
    onError: (e) => notify.error(refusalMessage(e, t('viewer.redaction.queue.review_failed'))),
    onSettled: () => {
      reviewing.current = false
    },
  })

  const apply = useAppMutation({
    mutationFn: ({ force }: { force: boolean }) => applyRedaction(documentId, versionId!, force, QUIET),
    onSuccess: (resp) => {
      notify.success(t('viewer.redaction.queue.queued', { count: Number(resp.candidate_count) }))
      void qc.invalidateQueries({ queryKey: ['redaction-candidates', documentId] })
      // The worker writes a new version and moves current_version_id.
      void qc.invalidateQueries({ queryKey: ['document', documentId] })
      setConfirming(false)
      settle.current?.(true)
    },
    // A hold arrives as 423 LEGAL_HOLD (and the licence gate as 423 too): decided by the body.
    onError: (e) => {
      settle.current?.(false)
      notify.error(redactionErrorMessage(e, t('viewer.redaction.queue.apply_failed')))
    },
    onSettled: () => {
      inFlight.current = false
      settle.current = null
    },
  })

  const candidates = useMemo(() => candidatesQ.data?.candidates ?? [], [candidatesQ.data])
  const all = useMemo(() => allQ.data?.candidates ?? [], [allQ.data])
  const counts = useMemo(() => countByStatus(all), [all])
  // The type filter offers every type of the queue, whatever the status filter shows.
  const types = useMemo(() => Array.from(new Set(all.map((c) => c.entity_type))).sort(), [all])
  const approvedCount = counts.approved ?? 0
  // The server holds more than the list could carry: approved candidates past it are not counted.
  const capped = Number(allQ.data?.total ?? 0) > all.length
  // Fail safe: a count that may read low never skips the administrator's confirmation (B-M2).
  const needsAdminConfirm = capped || approvedCount > BULK_APPLY_THRESHOLD
  const figure = isolateCount(formatNumber(approvedCount), capped)

  const run = (force: boolean) => {
    if (inFlight.current || !versionId) return
    if (blockedNow.current) {
      setConfirming(false)
      notify.error(blockedNow.current)
      return
    }
    // The lock is taken as the request goes out; if the drawn-region burn holds it, nothing is sent.
    const held = reserveBurn(versionId)
    if (!held) {
      notify.error(t('viewer.redaction.blocked'))
      return
    }
    settle.current = held
    inFlight.current = true
    apply.mutate({ force })
  }

  if (!versionId) {
    return <p className="text-sm text-muted-foreground">{t('viewer.redaction.queue.needs_version')}</p>
  }

  const blocked = applyBlockedReason || undefined
  const unavailable = approvedCount === 0 || apply.isPending || applyBlockedReason !== undefined
  const onApply = () => {
    if (unavailable) return
    if (needsAdminConfirm && !isAdminCaller) {
      notify.error(t('viewer.redaction.queue.bulk_admin_only', { limit: formatNumber(BULK_APPLY_THRESHOLD) }))
      return
    }
    if (needsAdminConfirm) setConfirming(true)
    else run(false)
  }

  return (
    <div className="flex flex-col gap-3" data-testid="redaction-queue">
      <p className="text-sm">
        <span className="font-medium">{t('viewer.redaction.queue.total', { count: Number(allQ.data?.total ?? 0) })}</span>{' '}
        <span className="text-xs text-muted-foreground">
          {t('viewer.redaction.queue.summary', {
            pending: formatNumber(counts.pending ?? 0),
            approved: formatNumber(approvedCount),
            rejected: formatNumber(counts.rejected ?? 0),
            applied: formatNumber(counts.applied ?? 0),
          })}
        </span>
      </p>

      <div className="grid grid-cols-2 gap-2">
        <LabeledSelect
          label={t('viewer.redaction.queue.status_filter')}
          value={statusFilter}
          onValueChange={(v) => setStatusFilter(v as Filter)}
          options={(Object.keys(FILTER_LABEL) as Filter[]).map((value) => ({ value, label: t(FILTER_LABEL[value]) }))}
        />
        <LabeledSelect
          label={t('viewer.redaction.queue.type_filter')}
          value={typeFilter || ALL}
          onValueChange={(v) => setTypeFilter(v === ALL ? '' : v)}
          options={[{ value: ALL, label: t('viewer.redaction.queue.all_types') }, ...types.map((v) => ({ value: v, label: v }))]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          aria-disabled={unavailable || undefined}
          aria-describedby={blocked ? reasonId : undefined}
          title={blocked}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={onApply}
        >
          <Play aria-hidden="true" />
          {apply.isPending ? t('viewer.redaction.queue.queuing') : t('viewer.redaction.queue.apply', { count: approvedCount, figure })}
        </Button>
        {blocked && (
          <span id={reasonId} className="text-xs text-muted-foreground">
            {blocked}
          </span>
        )}
        {needsAdminConfirm && (
          <span className="text-xs text-warning-strong">
            {capped
              ? t('viewer.redaction.queue.bulk_capped', { cap: formatNumber(all.length) })
              : t('viewer.redaction.queue.bulk_warning', { count: approvedCount, limit: formatNumber(BULK_APPLY_THRESHOLD) })}
          </span>
        )}
      </div>

      {candidatesQ.isLoading || (statusFilter === 'pending' && candidates.length === 0 && allQ.isLoading) ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('viewer.redaction.queue.loading')}
        </p>
      ) : candidatesQ.isError ? (
        <div className="flex flex-col items-start gap-2 text-sm" data-testid="redaction-candidates-error">
          <p className="text-muted-foreground">{t('viewer.redaction.queue.load_failed')}</p>
          <Button size="sm" variant="outline" onClick={() => void candidatesQ.refetch()} loading={candidatesQ.isFetching}>
            <RotateCcw aria-hidden="true" />
            {t('common:actions.retry')}
          </Button>
        </div>
      ) : candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {statusFilter !== 'pending'
            ? t('viewer.redaction.queue.empty')
            : allQ.isSuccess && all.length === 0
              ? t('viewer.redaction.queue.empty_none')
              : t('viewer.redaction.queue.empty_pending')}
        </p>
      ) : (
        <>
          {reviewBlockedReason && (
            <p id={reviewReasonId} className="text-xs text-muted-foreground">
              {reviewBlockedReason}
            </p>
          )}
          <ul className="divide-y divide-border">
            {candidates.map((c) => (
              <CandidateRow
                key={c.id}
                candidate={c}
                busy={review.isPending}
                blockedBy={reviewBlockedReason ? reviewReasonId : undefined}
                onAction={(action) => {
                  if (reviewing.current || reviewBlockedReason) return
                  reviewing.current = true
                  review.mutate({ id: c.id, action })
                }}
              />
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open && !apply.isPending) setConfirming(false)
        }}
        title={t('viewer.redaction.queue.confirm_title')}
        description={
          capped
            ? t('viewer.redaction.queue.confirm_text_capped', { n: formatNumber(approvedCount) })
            : t('viewer.redaction.queue.confirm_text', { count: approvedCount })
        }
        confirmLabel={capped ? t('common:actions.apply') : t('viewer.redaction.apply', { count: approvedCount })}
        loading={apply.isPending}
        onConfirm={() => run(true)}
      />
    </div>
  )
}

function countByStatus(rows: RedactionCandidate[]): Partial<Record<RedactionStatus, number>> {
  const out: Partial<Record<RedactionStatus, number>> = {}
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1
  return out
}
