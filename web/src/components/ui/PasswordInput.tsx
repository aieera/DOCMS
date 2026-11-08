import { forwardRef, useId, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Eye, EyeOff } from 'lucide-react'
import { Input, type InputProps } from '@/components/ui/shadcn/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/cn'

// Input with a show/hide toggle. Mirrors Input's `label`/`error` sugar, but
// renders that wrapper itself so the toggle button stays positioned against
// the input row rather than the whole labeled column. Composing via
// <FormField> works too — just omit label/error here.
//
// `capsLockWarning` (sign-in, SP6): while the input has focus, a key press that leaves Caps Lock
// on shows a "Caps Lock is on" status line under the input and joins it to the input's
// aria-describedby. The state is read from getModifierState('CapsLock') on keydown and keyup
// and cleared on blur. Browsers report it only on a key event, so focusing the field with
// Caps Lock already on shows nothing until the first key. The status element stays mounted
// (empty and visually hidden while the warning is off) so its text is inserted into a live
// region that already exists, which screen readers announce more reliably than a new node; its id
// is in aria-describedby only while the warning shows.
export type PasswordInputProps = Omit<InputProps, 'type'> & { capsLockWarning?: boolean }

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  (
    {
      className,
      disabled,
      label,
      error,
      id,
      capsLockWarning,
      onKeyDown,
      onKeyUp,
      onBlur,
      'aria-describedby': describedBy,
      ...props
    },
    ref,
  ) => {
    const { t } = useTranslation('common')
    const [visible, setVisible] = useState(false)
    const [capsOn, setCapsOn] = useState(false)
    const generated = useId()
    const inputId = id ?? generated
    const capsId = `${inputId}-caps`
    const showCaps = !!capsLockWarning && capsOn
    const readCaps = (e: KeyboardEvent<HTMLInputElement>) => setCapsOn(e.getModifierState('CapsLock'))
    const describedByAll = [describedBy, showCaps ? capsId : null].filter(Boolean).join(' ') || undefined
    const row = (
      <div className="relative">
        <Input
          ref={ref}
          id={inputId}
          type={visible ? 'text' : 'password'}
          aria-invalid={error ? true : undefined}
          className={cn('pe-11', className)}
          disabled={disabled}
          aria-describedby={describedByAll}
          onKeyDown={(e) => {
            readCaps(e)
            onKeyDown?.(e)
          }}
          onKeyUp={(e) => {
            readCaps(e)
            onKeyUp?.(e)
          }}
          onBlur={(e: FocusEvent<HTMLInputElement>) => {
            setCapsOn(false)
            onBlur?.(e)
          }}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          disabled={disabled}
          aria-label={visible ? t('a11y.hide_password') : t('a11y.show_password')}
          className="absolute inset-y-0 end-1.5 my-auto flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-shadow hover:text-foreground hover:shadow-xs focus-visible:outline-none focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    )
    // With the warning enabled the wrapper is always there, so the input keeps its place in the
    // tree (and its focus) as the line comes and goes.
    if (!label && !error && !capsLockWarning) return row
    return (
      <div className="space-y-1.5">
        {label && (
          <Label htmlFor={inputId} className={error ? 'text-destructive' : undefined}>
            {label}
          </Label>
        )}
        {row}
        {capsLockWarning && (
          <p
            id={capsId}
            role="status"
            className={showCaps ? 'flex items-center gap-1.5 text-xs leading-4 text-warning-strong' : 'sr-only'}
          >
            {showCaps && (
              <>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('a11y.caps_lock')}
              </>
            )}
          </p>
        )}
        {error && <p className="text-xs font-medium text-destructive">{error}</p>}
      </div>
    )
  },
)
PasswordInput.displayName = 'PasswordInput'
