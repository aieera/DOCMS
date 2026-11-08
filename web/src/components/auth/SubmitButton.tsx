import type { ReactNode, Ref } from 'react'
import { Loader2 } from 'lucide-react'

import { Button, type ButtonProps } from '@/components/ui/shadcn/button'

// `aria-disabled` (a request runs): looks off and ignores a press, but keeps focus, unlike `disabled`.
export const STEP_BUTTON = 'w-full px-4 aria-disabled:pointer-events-none aria-disabled:opacity-50'

export interface SubmitButtonProps {
  pending: boolean
  blocked: boolean
  icon?: ReactNode
  children: ReactNode
  variant?: ButtonProps['variant']
  testId?: string
  /** Its `data-focus` name, for a step that hands it focus on entry (`useEntryFocus`). */
  focusName?: string
  buttonRef?: Ref<HTMLButtonElement>
}

/**
 * The submit of every signed-out page (sign-in steps, invite, forgot, reset; spec SP6 4.1: `size="lg"`
 * with `px-4`). While a request runs it is `aria-disabled` (the hook ignores a second press), not
 * `disabled`: a disabled button drops the focus it holds, so the person would land on `<body>` and
 * the alert that follows would have nothing to return to. It is `disabled` only for a rate-limit
 * wait, and the step hands focus on when that happens.
 */
export function SubmitButton({ pending, blocked, icon, children, variant, testId, focusName, buttonRef }: SubmitButtonProps) {
  return (
    <Button
      ref={buttonRef}
      type="submit"
      size="lg"
      variant={variant}
      disabled={blocked}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      data-testid={testId}
      data-focus={focusName}
      className={STEP_BUTTON}
    >
      {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : icon}
      {children}
    </Button>
  )
}
