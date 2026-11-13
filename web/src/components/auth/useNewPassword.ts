// New password and Confirm, for the two pages that set one (invite, reset). Not a component, so it
// lives beside NewPasswordFields (react-refresh).
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { failingField, type PasswordPolicy } from '@/lib/passwordPolicy'
import type { NewPasswordFieldsProps } from './NewPasswordFields'

/**
 * The two values, which field the last refusal marked, and the checks before a send. A refusal is
 * said out loud, as the server's own refusal is (A I-1): the caller's alert and the field's
 * `aria-invalid` are drawn first (`flushSync`), then the field that fails takes the focus. An edit
 * lifts the mark, and `onEdit` lets the caller lift its alert. The pair is held to the tenant's
 * `policy`, the default one when there is none; `fields` carries it to the rules it draws.
 */
export function useNewPassword(onEdit: () => void, policy?: PasswordPolicy) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [invalid, setInvalid] = useState<NewPasswordFieldsProps['invalid']>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)

  const mark = (field: 'password' | 'confirm', alert?: () => void) => {
    flushSync(() => {
      alert?.()
      setInvalid(field)
    })
    ;(field === 'confirm' ? confirmRef : passwordRef).current?.focus()
  }

  const fields: NewPasswordFieldsProps = {
    password,
    confirm,
    invalid,
    policy,
    passwordRef,
    confirmRef,
    onPasswordChange: (value) => {
      setPassword(value)
      setInvalid(null)
      onEdit()
    },
    onConfirmChange: (value) => {
      setConfirm(value)
      setInvalid(null)
      onEdit()
    },
  }

  return {
    fields,
    password,
    /** True when the pair can go; else `alert` is drawn, the failing field marked and focused. */
    check(alert: () => void): boolean {
      const field = failingField(password, confirm, policy)
      if (field) mark(field, alert)
      return field === null
    },
    /** The server refused the password itself (PF-4): marked and focused, under its alert. */
    refused: () => mark('password'),
    focusPassword: () => passwordRef.current?.focus(),
  }
}
