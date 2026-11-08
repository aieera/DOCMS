// What the sign-in steps share besides the controller: the tenant and email checks before an
// action, and where focus goes when a step mounts, when the control that had it goes away, and after
// a refused code. Not a component, so it lives beside them (react-refresh).
import { useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import { isWorkEmail } from '@/components/auth/workEmail'
import { focusIsLost } from '@/lib/focusIsLost'
import { TENANT_SLUG_RE } from '@/lib/tenantHint'
import type { SignInAlert, SignInController } from '../useSignIn'

export interface CredentialFieldsState {
  /** The tenant input; null while the chip is locked (a locked chip always holds a valid slug). */
  tenantRef: RefObject<HTMLInputElement>
  emailRef: RefObject<HTMLInputElement>
  tenantInvalid: boolean
  emailInvalid: boolean
  /** On blur: a typed address that is not a full one is flagged; an empty field is not, yet. */
  flagEmailIfTyped(): void
  /**
   * Before an action: flags what fails and focuses the first field that does (spec SP6 4.4). SSO
   * needs only the tenant.
   */
  check(o?: { tenantOnly?: boolean }): boolean
}

/** The tenant and email checks of a form that asks for both: sign-in's steps, and forgot-password. */
export function useCredentialFields(c: Pick<SignInController, 'tenant' | 'email'>): CredentialFieldsState {
  const tenantRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const [tenantFlagged, setTenantFlagged] = useState(false)
  const [emailFlagged, setEmailFlagged] = useState(false)
  // The one slug pattern (PF-16), on what the server would look up: it trims.
  const tenantOk = TENANT_SLUG_RE.test(c.tenant.trim())
  const emailOk = isWorkEmail(c.email)

  return {
    tenantRef,
    emailRef,
    // A flag lifts by itself once the value is right: the message never outlives the mistake.
    tenantInvalid: tenantFlagged && !tenantOk,
    emailInvalid: emailFlagged && !emailOk,
    flagEmailIfTyped: () => {
      if (c.email.trim() !== '') setEmailFlagged(true)
    },
    check: ({ tenantOnly = false } = {}) => {
      // Drawn before the focus moves: a field focused first is announced without its error.
      flushSync(() => {
        setTenantFlagged(true)
        if (!tenantOnly) setEmailFlagged(true)
      })
      if (!tenantOk) {
        tenantRef.current?.focus()
        return false
      }
      if (!tenantOnly && !emailOk) {
        emailRef.current?.focus()
        return false
      }
      return true
    },
  }
}

/**
 * Focus on entry. The card is keyed by step, so a step's mount is its entry: focus goes to the
 * control `back()` named (its `data-focus`, PF-43), else to `entry()`. Returns the ref for the step's
 * `<form>`, which bounds the lookup.
 */
export function useEntryFocus(
  c: Pick<SignInController, 'focusTarget'>,
  entry: () => HTMLElement | null | undefined,
): RefObject<HTMLFormElement> {
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const opener = c.focusTarget
      ? form.current?.querySelector<HTMLElement>(`[data-focus="${c.focusTarget}"]`)
      : null
    ;(opener ?? entry())?.focus()
    // Once, on mount: that is the step change. `focusTarget` is read as it was when the step opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return form
}

/**
 * Moves focus to `to` when the control that had it went away or went disabled, so it does not fall
 * to `<body>`. Focus anywhere else (the field the person pressed Enter in) is left where it is.
 */
export function handFocusOn(to: HTMLElement | null | undefined): void {
  const active = document.activeElement as (HTMLElement & { disabled?: boolean }) | null
  if (focusIsLost() || active?.disabled === true) to?.focus()
}

// The code in the field is spent: refused, or replaced by a new one.
const SPENT: ReadonlySet<SignInAlert['kind']> = new Set(['code_invalid', 'totp_refused', 'email_resent', 'sms_resent'])

/**
 * After this step's own attempt: a spent code is cleared and the field focused, so the next one
 * starts clean and Verify can't send it again; a rate-limit wait disables the submit, which may have
 * had focus.
 */
export function useAfterAttempt(
  c: SignInController,
  submitted: RefObject<boolean>,
  field: RefObject<HTMLElement>,
  clear: () => void,
) {
  useEffect(() => {
    if (!submitted.current || !c.alert) return
    const spent = SPENT.has(c.alert.kind) || c.alert.codeRefused === true
    if (spent) clear()
    if (c.alert.kind === 'rate_limited') handFocusOn(field.current)
    else if (spent) field.current?.focus()
    // Once per alert: a new attempt makes a new alert object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.alert])
}
