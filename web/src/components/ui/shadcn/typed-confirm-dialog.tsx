import { useEffect, useId, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './alert-dialog'
import { buttonVariants } from './button'
import { Input } from './input'
import { cn } from '@/lib/cn'

interface TypedConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  /**
   * The exact string the user must type to enable the action. Match is
   * case-sensitive and whitespace-sensitive — same UX as GitHub's
   * "type the repository name to confirm" pattern — but Unicode-normalised
   * (NFC) on both sides, so a name stored with its combining marks in one
   * order matches the same name typed with them in another (Arabic
   * diacritics, accents). The expected value is rendered inline in the
   * description for clarity.
   */
  expectedValue: string
  /** Label of the input field. Defaults to "Type to confirm". */
  inputLabel?: string
  /**
   * Direction of the field and of the value shown beside it. `auto` (default)
   * suits a name, which may be in either script; `ltr` suits a fixed word the
   * user types letter for letter (DELETE, EMPTY).
   */
  inputDir?: 'ltr' | 'auto'
  confirmLabel?: string
  destructive?: boolean
  loading?: boolean
  onConfirm: () => void
  /**
   * Optional test-id forwarded to the confirm button so callers can
   * target it without relying on visual labels (which may vary by
   * destructive surface).
   */
  confirmTestId?: string
  /**
   * Runs when the dialog has closed and focus is about to return to its opener.
   * `event.preventDefault()` takes focus over: for a page whose confirm removed the
   * very control that opened the dialog, so there is nothing to return to.
   */
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * AlertDialog variant for high-risk destructive actions (workspace delete,
 * legal-hold release, etc.) that gates the confirm button behind an
 * exact-match typed value. Matches GitHub / Linear's "type the name to
 * confirm" pattern.
 *
 * Differs from ConfirmDialog: confirm stays disabled until the input
 * exactly matches expectedValue. Input is auto-cleared each time the
 * dialog opens so re-opening doesn't accidentally land on a confirmable
 * state.
 */
export function TypedConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  expectedValue,
  inputLabel,
  inputDir = 'auto',
  confirmLabel,
  destructive,
  loading,
  onConfirm,
  confirmTestId,
  onCloseAutoFocus,
}: TypedConfirmDialogProps) {
  const { t } = useTranslation('common')
  const [typed, setTyped] = useState('')
  const labelId = useId()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) setTyped('')
  }, [open])

  const matches = typed.normalize('NFC') === expectedValue.normalize('NFC')
  const canConfirm = matches && !loading

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        // Focus the field from here, not with `autoFocus`: autoFocus fires
        // during commit, before Radix dispatches this event, and then Radix
        // skips it, so the opener is never recorded and focus is not returned
        // to it on close.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          inputRef.current?.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {description}
            <span className="mt-3 block">
              {/* The sentence is translated whole; the value is the component's own
                  child (the `<code/>` slot is empty in the catalogue), so a name that
                  contains markup is shown, never parsed. */}
              <Trans
                i18nKey="actions.typed_confirm_hint"
                ns="common"
                components={{
                  code: (
                    <code dir={inputDir} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {expectedValue}
                    </code>
                  ),
                }}
              />
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* The frame stacks its children without a gap: header, field, footer. */}
        <div className="mt-4">
          <Input
            ref={inputRef}
            id={labelId}
            label={inputLabel ?? t('actions.type_to_confirm')}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            dir={inputDir}
            autoComplete="off"
            data-testid="typed-confirm-input"
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={!canConfirm}
            onClick={(e) => {
              // Match ConfirmDialog's pattern: preventDefault so the
              // dialog stays open while the parent's mutation flips
              // loading; the parent closes the dialog on success.
              e.preventDefault()
              if (canConfirm) onConfirm()
            }}
            className={cn(destructive && buttonVariants({ variant: 'destructive' }))}
            data-testid={confirmTestId ?? 'typed-confirm-confirm'}
          >
            {loading && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {confirmLabel ?? t('actions.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
