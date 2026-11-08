import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ShieldCheck } from 'lucide-react'

import { declareRecord, listCategories } from '@/api/records'
import { useAppMutation } from '@/hooks/useAppMutation'
import { isolate } from '@/lib/bidi'
import { refusalMessage } from '@/lib/refusals'
import { Dialog } from '@/components/ui/Dialog'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/shadcn/button'
import { Label } from '@/components/ui/label'

import { recordQueryKey } from './useRecord'

interface Props {
  documentId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Declares the document as a record in a series of the file plan. Declaring freezes the document
 * until its disposition. With no series configured the dialog says where to set the file plan up.
 */
export function DeclareRecordDialog({ documentId, open, onOpenChange }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [catId, setCatId] = useState('')
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['record-categories'],
    queryFn: listCategories,
    enabled: open,
  })
  const series = (data ?? []).filter((c) => c.node_type === 'series')
  // A retry after a failure is loading again, not still failed.
  const loading = isLoading || (isError && isFetching)

  // Each opening starts with nothing picked.
  const setOpen = (next: boolean) => {
    if (!next) setCatId('')
    onOpenChange(next)
  }

  const declare = useAppMutation({
    // The failure is reported below, once (a held refusal in the user's language: lib/refusals),
    // so the client's own toast is switched off.
    mutationFn: () => declareRecord(documentId, catId, { suppressErrorToast: true }),
    onSuccess: () => {
      toast.success(t('viewer.records.toasts.declared'))
      setOpen(false)
      void qc.invalidateQueries({ queryKey: recordQueryKey(documentId) })
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.records.errors.declare'))),
  })

  const cancel = (
    <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={declare.isPending}>
      {t('common:actions.cancel')}
    </Button>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t('viewer.records.declare.title')}
      description={t('viewer.records.declare.description')}
      size="sm"
    >
      {loading ? (
        <p className="text-sm text-muted-foreground" data-testid="declare-record-loading">{t('viewer.records.declare.loading')}</p>
      ) : isError ? (
        // Not "no series": the list could not be read, so say that and offer the retry.
        <div className="space-y-4" data-testid="declare-record-error">
          <ErrorState size="sm" message={t('viewer.records.declare.load_error')} onRetry={() => void refetch()} />
          <div className="flex justify-end gap-2">{cancel}</div>
        </div>
      ) : series.length === 0 ? (
        // No file plan configured yet: an empty <select> looks broken, so guide the admin to build
        // the file plan (retention schedules + at least one series) before records can be declared.
        // A plain <a> so it works without a router in isolation; it is a rare cross-area jump.
        <div className="space-y-4">
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs" data-testid="declare-record-empty">
            <span className="font-medium">{t('viewer.records.declare.empty_title')}</span>
            <span className="text-muted-foreground">
              <Trans
                i18nKey="viewer.records.declare.empty_body"
                ns="documents"
                components={{ 1: <a href="/admin/records-retention?tab=records" className="text-primary underline underline-offset-2" /> }}
              />
            </span>
          </div>
          <div className="flex justify-end gap-2">{cancel}</div>
        </div>
      ) : (
        <form
          onSubmit={(e) => { e.preventDefault(); if (catId && !declare.isPending) declare.mutate(undefined) }}
          className="space-y-4"
        >
          <div className="space-y-1.5" data-testid="declare-record-picker">
            <Label htmlFor="declare-record-series">{t('viewer.records.declare.series')}</Label>
            <select
              id="declare-record-series"
              className="flex h-9 w-full rounded-md border border-input bg-outline-bg px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo"
              dir="auto"
              value={catId}
              onChange={(e) => setCatId(e.target.value)}
            >
              <option value="">{t('viewer.records.declare.pick')}</option>
              {series.map((c) => (
                <option key={c.id} value={c.id}>{c.code ? `${c.code} — ` : ''}{isolate(c.name)}</option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            {cancel}
            <Button type="submit" disabled={!catId} loading={declare.isPending} data-testid="declare-confirm">
              <ShieldCheck aria-hidden="true" /> {t('viewer.records.declare.confirm')}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
