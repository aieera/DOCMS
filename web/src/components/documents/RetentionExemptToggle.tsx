import { useId, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useAppMutation } from '@/hooks/useAppMutation'
import { refusalMessage } from '@/lib/refusals'
import { toast } from 'sonner'
import { ShieldCheck } from 'lucide-react'

import { Button } from '@/components/ui/shadcn/button'
import { Dialog } from '@/components/ui/Dialog'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ConfirmDialog } from '@/components/ui/shadcn/confirm-dialog'
import { setRetentionExempt } from '@/api/documents'
import type { Document } from '@/types/api'

interface Props {
  doc: Document
  /**
   * Permission gate from the parent. When false, the toggle is hidden
   * entirely — exempting a document is an admin-capability operation
   * (the backend enforces this too via the policy service, but
   * surfacing the control to a user who'd just be denied is bad UX).
   */
  canManage: boolean
}

/**
 * Per-document retention exemption toggle.
 *
 * Distinct from legal hold (a separate panel surfaces that):
 *   - Legal hold = litigation-driven, freezes ALL lifecycle changes.
 *   - Retention exempt = business waiver, only excludes the doc from
 *     the retention sweep. Documents can still be edited, archived
 *     manually, shared, etc.
 *
 * Setting exempt=true requires a justification string — the audit
 * event (dms.document.retention_exempt_set.v1) carries it so a future
 * FRCP / SOX reviewer can reconstruct the business reason.
 */
export function RetentionExemptToggle({ doc, canManage }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const reasonId = useId()
  const [setOpen, setSetOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)

  const m = useAppMutation({
    mutationFn: (vars: { exempt: boolean; reason?: string }) =>
      // The hook reports a failure, once (a held refusal in the user's language: lib/refusals):
      // the client's own toast is switched off (PF-14).
      setRetentionExempt(doc.id, vars.exempt, vars.reason, { suppressErrorToast: true }),
    onSuccess: (_data, vars) => {
      toast.success(vars.exempt ? t('viewer.retention.set_done') : t('viewer.retention.cleared'))
      qc.invalidateQueries({ queryKey: ['document', doc.id] })
      setSetOpen(false)
      setConfirmRemove(false)
      setReason('')
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.retention.update_failed'))),
  })

  if (!canManage && !doc.retention_exempt) return null

  return (
    <div className="flex flex-col gap-2" data-testid="retention-exempt">
      {/* The section titles itself, like the tags and the description: the inspector adds no heading. */}
      <div className="flex items-center gap-2">
        <h2 className="text-sm leading-5 font-semibold">{t('viewer.retention.title')}</h2>
        {doc.retention_exempt ? (
          <StatusBadge tone="chart-5" icon={ShieldCheck} data-testid="retention-exempt-badge">
            {t('viewer.retention.exempt')}
          </StatusBadge>
        ) : (
          <StatusBadge tone="muted" data-testid="retention-not-set-badge">
            {t('viewer.retention.not_set')}
          </StatusBadge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {doc.retention_exempt ? t('viewer.retention.text_exempt') : t('viewer.retention.text_none')}
      </p>
      {doc.retention_exempt && doc.retention_exempt_reason && (
        <p className="text-xs">
          <span className="font-medium">{t('viewer.retention.reason')}</span>{' '}
          <span dir="auto" className="text-muted-foreground">{doc.retention_exempt_reason}</span>
        </p>
      )}
      {canManage && (
        <div>
          {doc.retention_exempt ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmRemove(true)}
              data-testid="retention-exempt-clear"
            >
              {t('viewer.retention.clear')}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSetOpen(true)}
              data-testid="retention-exempt-set"
            >
              {t('viewer.retention.set')}
            </Button>
          )}
        </div>
      )}

      <Dialog
        open={setOpen}
        onOpenChange={(o) => { setSetOpen(o); if (!o) setReason('') }}
        title={t('viewer.retention.dialog_title')}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const trimmed = reason.trim()
            if (!trimmed) { toast.error(t('viewer.retention.reason_required')); return }
            m.mutate({ exempt: true, reason: trimmed })
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor={reasonId} className="mb-1 block text-sm font-medium">{t('viewer.retention.business_reason')}</label>
            <textarea
              id={reasonId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              autoFocus
              maxLength={1000}
              required
              placeholder={t('viewer.retention.placeholder')}
              // An empty field has no text to take a direction from: the placeholder follows the page.
              dir={reason ? 'auto' : undefined}
              className="w-full rounded-md border border-border bg-background p-2 text-sm"
              data-testid="retention-exempt-reason"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {t('viewer.retention.hint')}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setSetOpen(false)} disabled={m.isPending}>
              {t('common:actions.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={m.isPending || !reason.trim()}
              loading={m.isPending}
              data-testid="retention-exempt-submit"
            >
              {t('viewer.retention.submit')}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t('viewer.retention.confirm_title')}
        description={t('viewer.retention.confirm_text')}
        confirmLabel={t('viewer.retention.clear')}
        loading={m.isPending}
        onConfirm={() => m.mutate({ exempt: false, reason: '' })}
      />
    </div>
  )
}
