import { forwardRef, useId } from 'react'

import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/shadcn/input'
import { digitsOnly } from '@/lib/authCodes'

interface CodeFieldProps {
  /** `totp` keeps six digits. `recovery` takes what is typed; the caller normalises it on submit. */
  kind?: 'totp' | 'recovery'
  label: string
  hint?: string
  /** The id of something outside the field that a screen reader should read with it. */
  describedBy?: string
  value: string
  onChange: (value: string) => void
  error?: string | null
  autoFocus?: boolean
  'data-testid'?: string
}

/**
 * A code box and its one inline message. No `maxLength` on purpose: the browser would cut a pasted
 * `123 456` at the space, before the filter could drop it.
 */
export const CodeField = forwardRef<HTMLInputElement, CodeFieldProps>(
  ({ kind = 'totp', label, hint, describedBy, value, onChange, error, autoFocus, 'data-testid': testId }, ref) => {
    const id = useId()
    const hintId = `${id}-hint`
    const errorId = `${id}-error`
    const description = [describedBy, hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined
    const totp = kind === 'totp'
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        <Input
          ref={ref}
          id={id}
          value={value}
          onChange={(e) => onChange(totp ? digitsOnly(e.target.value).slice(0, 6) : e.target.value)}
          inputMode={totp ? 'numeric' : 'text'}
          autoComplete={totp ? 'one-time-code' : 'off'}
          autoCapitalize={totp ? undefined : 'characters'}
          spellCheck={false}
          dir="ltr"
          className="max-w-[220px] font-mono"
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={description}
          data-testid={testId}
        />
        {hint && (
          <p id={hintId} className="text-xs leading-4 text-muted-foreground">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  },
)
CodeField.displayName = 'CodeField'
