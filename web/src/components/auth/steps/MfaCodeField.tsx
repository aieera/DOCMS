import { forwardRef, useId, type InputHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/shadcn/input'
import { cn } from '@/lib/cn'

export interface MfaCodeFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'dir'> {
  label: string
  value: string
  onValue(value: string): void
  /** The step refused to send it: "Enter the whole code." under the field, joined to it. */
  incomplete: boolean
}

/**
 * A second-factor code field (the code step and the recovery step): its label, the input, always
 * left to right, and the incomplete-code line with the canvas ring.
 */
export const MfaCodeField = forwardRef<HTMLInputElement, MfaCodeFieldProps>(
  ({ label, value, onValue, incomplete, className, ...input }, ref) => {
    const { t } = useTranslation('auth')
    const id = useId()
    const errorId = `${id}-error`
    return (
      <div>
        <Label htmlFor={id} className="mb-1.5 block">
          {label}
        </Label>
        <Input
          ref={ref}
          id={id}
          dir="ltr"
          value={value}
          onChange={(e) => onValue(e.target.value)}
          aria-invalid={incomplete || undefined}
          aria-describedby={incomplete ? errorId : undefined}
          className={cn('h-10', className, incomplete && 'border-destructive ring-[3px] ring-destructive/20')}
          {...input}
        />
        {incomplete ? (
          <p id={errorId} className="mt-1.5 text-xs leading-4 text-destructive">
            {t('mfa.code_incomplete')}
          </p>
        ) : null}
      </div>
    )
  },
)
MfaCodeField.displayName = 'MfaCodeField'
