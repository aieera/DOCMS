import { useId, type Ref } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/shadcn/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/cn'

// The sign-in "Work email" field (spec SP6 4.4). The caller decides when it is invalid (on blur
// and on submit, with `isWorkEmail` from ./workEmail) and passes `invalid`; the field shows the
// message and the canvas ring.
//
// BUG-C: autoComplete="username" and name="login-email" stay. With "email", Chrome offers every
// address ever typed in any email field; "username" scopes suggestions to the saved credentials
// for this site and stays compatible with password managers.
//
// The message sits in a polite live region that is always present, so an error that appears on
// blur is announced when it is inserted. The input keeps its place in the tree, so it keeps
// focus when it turns invalid.
export interface EmailFieldProps {
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  invalid?: boolean
  inputRef?: Ref<HTMLInputElement>
}

export function EmailField({ value, onChange, onBlur, invalid, inputRef }: EmailFieldProps) {
  const { t } = useTranslation('auth')
  const id = useId()
  const errorId = `${id}-error`
  return (
    <div>
      <Label htmlFor={id} className="mb-1.5 block">
        {t('field.email')}
      </Label>
      <Input
        ref={inputRef}
        id={id}
        type="email"
        name="login-email"
        autoComplete="username"
        dir="ltr"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={t('field.email_placeholder')}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? errorId : undefined}
        className={cn('h-10', invalid && 'border-destructive ring-[3px] ring-destructive/20')}
      />
      <div aria-live="polite">
        {invalid ? (
          <p id={errorId} className="mt-1.5 text-xs leading-4 text-destructive">
            <Trans i18nKey="auth:field.email_invalid" components={[<bdi key="example" dir="ltr" />]} />
          </p>
        ) : null}
      </div>
    </div>
  )
}
