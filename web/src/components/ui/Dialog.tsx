// Compat shim. The real implementation now lives in
// ./shadcn/dialog.tsx (canonical Radix surface). This file
// preserves the bespoke `<Dialog open onOpenChange title
// description size>{children}</Dialog>` API for the 11
// remaining importers; new code should compose the canonical
// pieces directly (DialogContent + DialogHeader + DialogTitle
// + DialogDescription + DialogFooter).

import type { ComponentProps, ReactNode } from 'react'
import {
  Dialog as DialogRoot,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './shadcn/dialog'

// sm and md are base-dialog widths (spec 6.24). lg, xl and full keep their old
// max-w-* as a className, which beats the default 440 through cn, because
// 440-560 would shrink nine callers (deviation 7).
const sizeProps = {
  sm: { width: 440 },
  md: { width: 480 },
  lg: { className: 'max-w-2xl' },
  xl: { className: 'max-w-4xl' },
  full: { className: 'max-w-[90vw]' },
} as const satisfies Record<string, Pick<ComponentProps<typeof DialogContent>, 'width' | 'className'>>

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  size?: keyof typeof sizeProps
  /**
   * Runs when the dialog has closed and focus is about to return to its opener;
   * `event.preventDefault()` takes focus over (for a caller whose opener is gone).
   */
  onCloseAutoFocus?: (event: Event) => void
  children: ReactNode
}

export function Dialog({ open, onOpenChange, title, description, size = 'md', onCloseAutoFocus, children }: DialogProps) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      {/* When there's no description, explicitly pass aria-describedby={undefined}
          — Radix's documented opt-out — so it doesn't warn about a missing
          Description. With a description, DialogDescription auto-wires it. */}
      <DialogContent
        {...sizeProps[size]}
        {...(description ? {} : { 'aria-describedby': undefined })}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </DialogRoot>
  )
}
