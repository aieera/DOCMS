import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Lock } from 'lucide-react'

import { wormLock } from '@/api/integrity'
import { useAppMutation } from '@/hooks/useAppMutation'
import { refusalMessage } from '@/lib/refusals'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'

interface Props {
  documentId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

// The first day a lock may run until: a day is sent as its midnight UTC, and the server wants a
// time in the future, so that is tomorrow in UTC (YYYY-MM-DD, the date field's value).
function firstLockDay(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1))
  return d.toISOString().slice(0, 10)
}

/**
 * Applies a WORM object-lock to the stored file until a chosen day. The date is a calendar day,
 * sent as midnight UTC of that day; the field starts at `firstLockDay`, and an earlier day cannot
 * be applied. The lock is COMPLIANCE mode, which nobody can lift or shorten: the description says so.
 */
export function WormLockDialog({ documentId, open, onOpenChange }: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [until, setUntil] = useState('')
  const min = firstLockDay()
  // The field's own `min` stops a picked day; a typed one is checked here too.
  const valid = until !== '' && until >= min

  // Each opening starts from an empty date.
  const setOpen = (next: boolean) => {
    if (!next) setUntil('')
    onOpenChange(next)
  }

  const lock = useAppMutation({
    // The failure is reported below, once (a hold in the user's language, a licence lock in its
    // own words: lib/refusals), so the client's own toast is switched off.
    mutationFn: () => wormLock(documentId, new Date(until + 'T00:00:00Z').toISOString(), 'COMPLIANCE', { suppressErrorToast: true }),
    onSuccess: () => {
      toast.success(t('viewer.records.toasts.locked'))
      setOpen(false)
      void qc.invalidateQueries({ queryKey: ['worm', documentId] })
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.records.errors.lock'))),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t('viewer.records.worm.title')}
      description={t('viewer.records.worm.description')}
      size="sm"
    >
      <form
        onSubmit={(e) => { e.preventDefault(); if (valid && !lock.isPending) lock.mutate(undefined) }}
        className="space-y-4"
      >
        <Input
          type="date"
          label={t('viewer.records.worm.until')}
          value={until}
          min={min}
          onChange={(e) => setUntil(e.target.value)}
          dir="ltr"
          data-testid="worm-until"
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={lock.isPending}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={!valid} loading={lock.isPending} data-testid="worm-apply">
            <Lock aria-hidden="true" /> {t('viewer.records.worm.apply')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
