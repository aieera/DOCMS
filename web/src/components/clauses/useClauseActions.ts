// What the page does to a clause. Each call reports its own failure, once (PF-17). A confirmed
// change patches every cached copy, so the badge and the button flip at once, then the family is
// refetched to take the service's own values.
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { httpStatus } from '@/api/client'
import { approveClause, deleteClause, revokeClauseApproval, type Clause } from '@/api/clauses'
import { useAppMutation } from '@/hooks/useAppMutation'
import { notify } from '@/lib/notify'
import { reportMutationFailure } from './clauseMutationError'
import { clauseKeys, patchClauseInCaches } from './useClauseLibrary'
import { clauseVariationsKey } from './useClauseVariations'

const QUIET = { suppressErrorToast: true } as const

interface ClauseActionsOptions {
  /** Takes the clause out of the URL; resolves once it has gone. */
  clearSelection: () => Promise<unknown>
  /** The clause is gone from the list too: the page closes its dialog. */
  onDeleted: () => void
}

export function useClauseActions({ clearSelection, onDeleted }: ClauseActionsOptions) {
  const { t } = useTranslation('common')
  const qc = useQueryClient()
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: clauseKeys.all }),
      // The document viewer shows each match's approval and keeps its matches for a minute.
      qc.invalidateQueries({ queryKey: ['clause-matches'] }),
    ])

  /** Reports a failed change. A 404 means another tab deleted the clause: the reload shows that. */
  const failed = (title: string, error: unknown) => {
    reportMutationFailure(title, error)
    if (httpStatus(error) === 404) void refresh()
  }

  // In this order. With `clause` still in the URL, a refetched list without the row would send the
  // page looking for it (and report it gone); and focus can only land on a list that has lost the
  // row. The dialog stays open, busy, until then.
  const leaveDeleted = async (report: () => void) => {
    await clearSelection()
    await refresh()
    report()
    onDeleted()
  }

  const approve = useAppMutation({
    mutationFn: (id: string) => approveClause(id, QUIET),
    onSuccess: (_, id) => {
      patchClauseInCaches(qc, id, { approved_at: new Date().toISOString() })
      notify.success(t('clauses.approved_toast'))
      void refresh()
    },
    onError: (error) => failed(t('clauses.approve_error'), error),
  })

  const revoke = useAppMutation({
    mutationFn: (id: string) => revokeClauseApproval(id, QUIET),
    onSuccess: (_, id) => {
      patchClauseInCaches(qc, id, { approved_at: null, approved_by: null })
      notify.success(t('clauses.revoked'))
      void refresh()
    },
    onError: (error) => failed(t('clauses.revoke_error'), error),
  })

  const remove = useAppMutation({
    mutationFn: (id: string) => deleteClause(id, QUIET),
    onSuccess: () => leaveDeleted(() => notify.success(t('clauses.deleted'))),
    onError: (error) => {
      const report = () => reportMutationFailure(t('clauses.delete_error'), error)
      // Already gone, so there is nothing to retry: the dialog closes as it would have.
      if (httpStatus(error) === 404) return leaveDeleted(report)
      report()
    },
  })

  /** An edit the service has saved. */
  const applyEdit = (before: Clause, updated: Clause) => {
    // The service leaves empty fields out of its JSON, so an approval that is not there was cleared
    // (a new wording clears it, DEF-04): without these two the merge would keep the old one.
    patchClauseInCaches(qc, updated.id, { approved_at: null, approved_by: null, ...updated })
    void refresh()
    // How far each use drifts is measured against the wording.
    if (updated.body_text !== before.body_text) void qc.invalidateQueries({ queryKey: clauseVariationsKey(updated.id) })
  }

  return { approve, revoke, remove, applyEdit, refresh, busy: approve.isPending || revoke.isPending || remove.isPending }
}
