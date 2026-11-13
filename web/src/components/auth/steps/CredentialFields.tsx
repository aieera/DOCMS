import { forwardRef, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AuthAlert } from '@/components/auth/AuthAlert'
import { EmailField } from '@/components/auth/EmailField'
import { TenantField } from '@/components/auth/TenantField'
import { DirectionalIcon } from '@/components/shared/DirectionalIcon'
import { Label } from '@/components/ui/label'
import { STEP_BUTTON } from '@/components/auth/SubmitButton'
import { Button, type ButtonProps } from '@/components/ui/shadcn/button'
import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { cn } from '@/lib/cn'
import type { SignInAlert, SignInController } from '../useSignIn'
import type { CredentialFieldsState } from './useCredentialFields'

// The pieces the sign-in steps share: the tenant and email fields, the step's one alert, the
// secondary buttons, Back and the "or" rule. The submit is ../SubmitButton, shared with the other
// signed-out pages.

export function CredentialFields({ c, f }: { c: SignInController; f: CredentialFieldsState }) {
  const { t } = useTranslation('auth')
  return (
    <>
      {/* Read once at mount (the card is keyed by step): a tenant the person typed stays an input. */}
      <TenantField
        value={c.tenant}
        onChange={c.setTenant}
        initiallyLocked={c.tenantSource !== 'none'}
        error={f.tenantInvalid ? t('field.tenant_invalid') : null}
        inputRef={f.tenantRef}
      />
      <EmailField
        value={c.email}
        onChange={c.setEmail}
        onBlur={f.flagEmailIfTyped}
        invalid={f.emailInvalid}
        inputRef={f.emailRef}
      />
    </>
  )
}

// Kinds whose words live outside `auth:error.*`. A refused TOTP code says what My settings says for
// the same server answer (T14), so it is that one key. The only password the server refuses on this
// page is the change step's (`password_policy`), which it answers alike for the tenant's rules and for
// the temporary password reused, so its sentence names both.
const ALERT_KEY: Partial<Record<SignInAlert['kind'], string>> = {
  totp_refused: 'common:settings.totp.code_refused',
  password_policy: 'change.policy_refused',
  email_resent: 'mfa.resent_email',
  sms_resent: 'mfa.resent_sms',
}
const MUTED: ReadonlySet<SignInAlert['kind']> = new Set(['passkey_cancelled', 'push_pending', 'email_resent', 'sms_resent'])

/**
 * The step's failure, in catalogue words only (never the server's). A cancel, a push not yet
 * approved and a new code sent are muted statuses, not failures.
 */
export function StepAlert({ alert }: { alert: SignInAlert | null }) {
  const { t } = useTranslation('auth')
  if (!alert) return null
  return (
    <AuthAlert tone={MUTED.has(alert.kind) ? 'muted' : 'error'} reference={alert.reference}>
      {t(ALERT_KEY[alert.kind] ?? `error.${alert.kind}`, { count: alert.count })}
    </AuthAlert>
  )
}

/** A step's full-width 40px button that is not its submit (spec SP6 4.1: `size="lg"` with `px-4`). */
export const StepButton = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'outline', className, onClick, ...props }, ref) => (
    <Button
      ref={ref}
      type="button"
      size="lg"
      variant={variant}
      className={cn(STEP_BUTTON, className)}
      // A keyboard press still fires `click` on an `aria-disabled` button.
      onClick={(e) => (props['aria-disabled'] ? e.preventDefault() : onClick?.(e))}
      {...props}
    />
  ),
)
StepButton.displayName = 'StepButton'

/** A step's ghost "Back", its arrow mirrored in Arabic; `held` while a request runs on the step. */
export function BackButton({ onClick, held = false }: { onClick(): void; held?: boolean }) {
  const { t } = useTranslation('auth')
  return (
    <StepButton variant="ghost" aria-disabled={held || undefined} onClick={onClick}>
      <DirectionalIcon name="ArrowLeft" aria-hidden="true" />
      {t('common:actions.back')}
    </StepButton>
  )
}

/** "or" between the passkey and the other ways in. Decorative: the buttons say what they do. */
export function OrRule() {
  const { t } = useTranslation('auth')
  return (
    <div aria-hidden="true" className="my-1 flex items-center gap-3 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {t('action.or')}
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/**
 * "Keep me signed in on this device", behind `auth.rememberMe`. BB-602 has no backend yet, so the
 * choice is never sent: `/auth/login` decodes strictly, and an extra key would be a 400.
 */
export function RememberMe() {
  const { t } = useTranslation('auth')
  const id = useId()
  const [checked, setChecked] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => setChecked(v === true)} />
      <Label htmlFor={id} className="font-normal">
        {t('password.keep_signed_in')}
      </Label>
    </div>
  )
}
