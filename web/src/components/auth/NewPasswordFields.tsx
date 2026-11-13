import { useId, type Ref } from 'react'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/ui/PasswordInput'
import type { PasswordPolicy } from '@/lib/passwordPolicy'
import { PasswordPolicyList } from './PasswordPolicyList'

// New password, Confirm and the rules, for the two pages that set a password. Both fields name the
// list as their description, so a reader hears what is still unmet. The password takes the focus
// when the step opens; the refs let the page return it to the field a refusal marked (`invalid`).
// The page drives it through `useNewPassword`. The rules listed are the tenant's `policy`, the default
// one when the page has none.
export interface NewPasswordFieldsProps {
  password: string
  confirm: string
  onPasswordChange: (value: string) => void
  onConfirmChange: (value: string) => void
  passwordRef: Ref<HTMLInputElement>
  confirmRef: Ref<HTMLInputElement>
  /** The field the last refusal was about. */
  invalid: 'password' | 'confirm' | null
  policy?: PasswordPolicy
}

export function NewPasswordFields({
  password,
  confirm,
  onPasswordChange,
  onConfirmChange,
  passwordRef,
  confirmRef,
  invalid,
  policy,
}: NewPasswordFieldsProps) {
  const { t } = useTranslation('auth')
  const rulesId = useId()
  return (
    <>
      <PasswordInput
        ref={passwordRef}
        label={t('field.new_password')}
        name="new-password"
        autoComplete="new-password"
        autoFocus
        capsLockWarning
        className="h-10"
        value={password}
        onChange={(e) => onPasswordChange(e.target.value)}
        aria-describedby={rulesId}
        aria-invalid={invalid === 'password' || undefined}
      />
      <PasswordInput
        ref={confirmRef}
        label={t('field.confirm_password')}
        name="confirm-password"
        autoComplete="new-password"
        capsLockWarning
        className="h-10"
        value={confirm}
        onChange={(e) => onConfirmChange(e.target.value)}
        aria-describedby={rulesId}
        aria-invalid={invalid === 'confirm' || undefined}
      />
      <PasswordPolicyList id={rulesId} password={password} confirm={confirm} policy={policy} />
    </>
  )
}
