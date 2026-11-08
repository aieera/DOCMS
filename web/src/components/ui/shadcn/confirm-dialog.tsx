import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
import { cn } from '@/lib/cn'

interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  /** Plain text or rich content (emphasis, a short list); it is the dialog's accessible description. */
  description: ReactNode
  confirmLabel?: string
  /** Label of the Cancel button. Defaults to the common "Cancel". */
  cancelLabel?: string
  destructive?: boolean
  loading?: boolean
  onConfirm: () => void
  /**
   * Runs when the dialog has closed and focus is about to return to its opener.
   * `event.preventDefault()` takes focus over: for a page whose confirm removed the
   * very control that opened the dialog, so there is nothing to return to.
   */
  onCloseAutoFocus?: (event: Event) => void
}

// Convenience wrapper around the canonical AlertDialog primitives.
// API-compatible with the bespoke ./ConfirmDialog so call sites
// migrate with a single import-line change. Internally uses the
// canonical AlertDialog so it inherits the focus-trap, Escape-to-
// cancel, and aria-labelledby/aria-describedby wiring upstream.
// Cancel takes initial focus (Radix AlertDialog default) and focus
// returns to the opener on close.
//
// For dialogs that need richer content (form, multi-step flow,
// inline error message), compose AlertDialog primitives directly
// instead of using this wrapper.
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive,
  loading,
  onConfirm,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const { t } = useTranslation('common')
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {/* asChild on a <div>: a ReactNode description may hold block
              elements, which are not valid inside Radix's default <p>. */}
          <AlertDialogDescription asChild>
            <div>{description}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{cancelLabel ?? t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={loading}
            onClick={(e) => {
              // Prevent the default Radix behaviour of auto-closing on
              // click — the parent's onConfirm typically fires a
              // mutation that toggles `loading`, and the dialog should
              // stay open until the mutation resolves.
              e.preventDefault()
              onConfirm()
            }}
            className={cn(destructive && buttonVariants({ variant: 'destructive' }))}
          >
            {loading && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {confirmLabel ?? t('actions.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
