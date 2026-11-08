import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { FileLock2, Snowflake, Star } from 'lucide-react'

import { setVital, freezeRecord, unfreezeRecord, type DispositionState, type RecordRow } from '@/api/records'
import { useAppMutation } from '@/hooks/useAppMutation'
import { formatDate } from '@/lib/formatters'
import { refusalMessage } from '@/lib/refusals'
import { Button } from '@/components/ui/shadcn/button'

import { recordQueryKey, useRecord } from './useRecord'

// Every state key is spelled out, so a reader can grep for it.
const STATE_LABEL: Record<DispositionState, string> = {
  declared: 'viewer.records.state.declared',
  cutoff_pending: 'viewer.records.state.cutoff_pending',
  disposed: 'viewer.records.state.disposed',
  transferred: 'viewer.records.state.transferred',
}

// The calls report their failures once, below (a hold, record or WORM refusal in the user's
// language: lib/refusals), so the client's own toast is switched off.
const QUIET = { suppressErrorToast: true }

// The reason the freeze call sends: data for the audit trail, not text on screen.
const FREEZE_REASON = 'records freeze'

/**
 * A document's records state: the record's disposition state with its vital and frozen marks and
 * its cutoff date, plus (for managers, until it is disposed) the vital and freeze toggles
 * (DoD 5015.2 / ISO 15489 mechanisms). A document that is not a record says so.
 */
export function RecordStatus({ documentId, canManage }: { documentId: string; canManage: boolean }) {
  const { t } = useTranslation('documents')
  const { data: record, isLoading, isError, isFetching, refetch } = useRecord(documentId)

  if (isLoading || (isError && isFetching && record === undefined)) return null
  // A failed load is not "no record": say so, and offer the retry. (A refetch that fails with a
  // record already on screen keeps showing it.)
  if (isError && record === undefined) {
    return (
      <span className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="record-error">
        {t('viewer.records.load_error')}
        <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => void refetch()}>
          {t('common:actions.retry')}
        </Button>
      </span>
    )
  }
  if (!record) {
    return <span className="text-xs text-muted-foreground" data-testid="record-none">{t('viewer.records.none')}</span>
  }
  return <DeclaredRecord record={record} documentId={documentId} canManage={canManage} />
}

function DeclaredRecord({ record, documentId, canManage }: { record: RecordRow; documentId: string; canManage: boolean }) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const invalidate = () => qc.invalidateQueries({ queryKey: recordQueryKey(documentId) })

  const vital = useAppMutation({
    mutationFn: () => setVital(record.id, !record.vital_record, QUIET),
    onSuccess: () => {
      toast.success(record.vital_record ? t('viewer.records.toasts.vital_cleared') : t('viewer.records.toasts.vital_set'))
      void invalidate()
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.records.errors.vital'))),
  })
  const freeze = useAppMutation({
    mutationFn: () => (record.frozen ? unfreezeRecord(record.id, QUIET) : freezeRecord(record.id, FREEZE_REASON, QUIET)),
    onSuccess: () => {
      toast.success(record.frozen ? t('viewer.records.toasts.unfrozen') : t('viewer.records.toasts.frozen'))
      void invalidate()
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.records.errors.freeze'))),
  })

  const disposed = record.disposition_state === 'disposed' || record.disposition_state === 'transferred'
  const stateKey = STATE_LABEL[record.disposition_state]
  const vitalLabel = record.vital_record ? t('viewer.records.toggle.clear_vital') : t('viewer.records.toggle.mark_vital')
  const freezeLabel = record.frozen ? t('viewer.records.toggle.unfreeze') : t('viewer.records.toggle.freeze')

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="record-status">
      <FileLock2 aria-hidden="true" className={`h-3.5 w-3.5 ${disposed ? 'text-muted-foreground' : 'text-violet-500'}`} />
      <span className="font-medium">{t('viewer.records.label')}</span>
      <span className="rounded bg-muted px-1.5 py-0.5">{stateKey ? t(stateKey) : record.disposition_state}</span>
      {record.vital_record && (
        <span className="inline-flex items-center gap-0.5 text-foreground">
          <Star aria-hidden="true" className="h-3 w-3 fill-current text-amber-500" /> {t('viewer.records.vital')}
        </span>
      )}
      {record.frozen && (
        <span className="inline-flex items-center gap-0.5 text-foreground">
          <Snowflake aria-hidden="true" className="h-3 w-3 text-sky-500" /> {t('viewer.records.frozen')}
        </span>
      )}
      {record.cutoff_date && (
        <span className="text-muted-foreground">{t('viewer.records.cutoff', { date: formatDate(record.cutoff_date, { utc: true }) })}</span>
      )}
      {canManage && !disposed && (
        <span className="ms-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-1.5" disabled={vital.isPending}
            onClick={() => vital.mutate(undefined)} data-testid="toggle-vital" aria-label={vitalLabel} title={vitalLabel}>
            <Star aria-hidden="true" className={`h-3.5 w-3.5 ${record.vital_record ? 'fill-current text-amber-500' : ''}`} />
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-1.5" disabled={freeze.isPending}
            onClick={() => freeze.mutate(undefined)} data-testid="toggle-freeze" aria-label={freezeLabel} title={freezeLabel}>
            <Snowflake aria-hidden="true" className={`h-3.5 w-3.5 ${record.frozen ? 'text-sky-500' : ''}`} />
          </Button>
        </span>
      )}
    </div>
  )
}
