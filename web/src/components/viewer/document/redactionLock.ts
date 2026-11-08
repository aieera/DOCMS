// Why a burn may not run on this document, besides another burn (B-I1). Both Apply paths read it:
// the band's (drawn and found regions, `POST /redact`) and the queue's (`POST /redaction/apply`).
//
// The server does not guard these for us: neither burn path checks a declared record or a WORM
// lock (the worker writes the new version directly), and the queue's path checks no hold at all
// (DEF-13). So the viewer locks Apply itself, with the reason, and fails closed: while a state is
// being read Apply is unavailable (`false`), and a read that fails is the reason.
//
// - A legal hold: the in-band one (`onHold`, the lifecycle state), and a hold placed through the
//   compliance API (`legal_hold_documents`), which never changes the lifecycle state. That list
//   (`GET /compliance/holds?status=active&document_id=`) answers owners, admins and compliance
//   officers only, the viewer's managers: for anyone else such a hold stays the server's to refuse
//   (DEF-13), and is not guessed at here.
// - A declared record (declared or pending its cutoff: the server's `IsDeclaredRecord`).
// - A WORM lock on the stored file.
//
// The record and the WORM status share their keys with the Compliance tab and the More menu, so
// opening Redaction mode adds one request at most (the managers' hold list).
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { listActiveHolds } from '@/api/holds'
import { wormQuery } from '@/components/records/useIntegrity'
import { isDeclaredRecord, useRecord } from '@/components/records/useRecord'

import { useViewer } from './ViewerContext'

/** A reason a burn cannot run; `false` while that is still being read; `undefined` when nothing stops it. */
export type RedactionLock = string | false | undefined

export const activeHoldsKey = (documentId: string) => ['legal-holds', 'active', documentId] as const

/**
 * What stops a burn of this document now. `enabled` is whether the caller offers an Apply at all
 * (Redaction mode): nothing is read otherwise, and only the in-band hold is reported.
 */
export function useRedactionLock(enabled: boolean): RedactionLock {
  const { t } = useTranslation('documents')
  const { documentId, isManager, onHold } = useViewer()
  const record = useRecord(documentId, { enabled })
  const worm = useQuery({ ...wormQuery(documentId), enabled })
  const holds = useQuery({
    queryKey: activeHoldsKey(documentId),
    queryFn: () => listActiveHolds(documentId, { suppressErrorToast: true }),
    enabled: enabled && isManager,
  })

  if (onHold) return t('common:errors.legal_hold')
  if (!enabled) return undefined
  if (holds.data?.some((h) => h.is_active !== false)) return t('common:errors.legal_hold')
  if (isDeclaredRecord(record.data)) return t('viewer.redaction.record')
  if (worm.data?.locked) return t('viewer.redaction.worm')
  const reads = isManager ? [record, worm, holds] : [record, worm]
  if (reads.some((q) => q.isError && q.data === undefined)) return t('viewer.redaction.lock_unchecked')
  if (reads.some((q) => q.data === undefined)) return false
  return undefined
}
