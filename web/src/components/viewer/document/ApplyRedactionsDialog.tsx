// Apply the drawn and found regions (spec 7.5): a required reason, then the burn is queued. SP1's
// ConfirmDialog cannot hold its Confirm back, so this is the SP1 Dialog frame (deviation 6). Apply
// stays unavailable until the reason has text and while the request runs; it is `aria-disabled`,
// not `disabled`, so the button that was just pressed keeps focus (PF-13). A failure leaves the
// dialog open with the reason kept; the caller reports it (one toast, PF-14).
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'

import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/shadcn/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/shadcn/dialog'
import { Textarea } from '@/components/ui/shadcn/textarea'

export interface ApplyRedactionsDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** How many regions will be burned. */
  count: number
  /** Queues the burn with the trimmed reason. Resolves when it is queued; rejects (already reported) when not. */
  onConfirm(reason: string): Promise<void>
  /** Set when the burn cannot run now (another one started meanwhile): Apply stays unavailable and says why. */
  blockedReason?: string
}

export function ApplyRedactionsDialog({ open, onOpenChange, count, onConfirm, blockedReason }: ApplyRedactionsDialogProps) {
  const { t } = useTranslation('documents')
  const fieldId = useId()
  const hintId = useId()
  const blockedId = useId()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  // A double click must send one request: `busy` reaches the button a render after the second click.
  const inFlight = useRef(false)
  const trimmed = reason.trim()
  const unavailable = trimmed === '' || busy || Boolean(blockedReason)

  const setOpen = (next: boolean) => {
    // The request is on its way: the dialog stays until it is answered.
    if (!next && inFlight.current) return
    if (!next) setReason('')
    onOpenChange(next)
  }

  const apply = async () => {
    if (unavailable || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      await onConfirm(trimmed)
      setReason('')
    } catch {
      // Reported by the caller; the reason stays for another try.
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent width={440} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('viewer.redaction.apply', { count })}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={fieldId}>{t('viewer.redaction.reason')}</Label>
          <Textarea
            id={fieldId}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-required="true"
            rows={3}
            aria-describedby={hintId}
            // An empty field follows the page's direction; typed text finds its own (PF-22).
            dir={reason ? 'auto' : undefined}
          />
          <p id={hintId} className="text-xs text-muted-foreground">
            {t('viewer.redaction.reason_hint')}
          </p>
        </div>
        {blockedReason && (
          <p id={blockedId} className="text-sm text-warning-strong">
            {blockedReason}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {t('common:actions.cancel')}
          </Button>
          <Button
            type="button"
            aria-disabled={unavailable || undefined}
            // Without a reason, the button says what it is waiting for.
            aria-describedby={blockedReason ? blockedId : trimmed === '' ? hintId : undefined}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            onClick={() => void apply()}
          >
            {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
            {t('common:actions.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
