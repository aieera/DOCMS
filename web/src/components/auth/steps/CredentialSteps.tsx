import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { Link } from '@tanstack/react-router'
import { Trans, useTranslation } from 'react-i18next'
import { Fingerprint, Lock, Shield, ShieldCheck } from 'lucide-react'

import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { isWorkEmail } from '@/components/auth/workEmail'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/PasswordInput'
import { Capable, can } from '@/lib/capabilities'
import { TENANT_SLUG_RE } from '@/lib/tenantHint'
import type { SignInController } from '../useSignIn'
import { AUTH_LINK } from '../authLink'
import { SubmitButton } from '../SubmitButton'
import { CredentialFields, OrRule, RememberMe, StepAlert, StepButton } from './CredentialFields'
import { handFocusOn, useCredentialFields, useEntryFocus } from './useCredentialFields'

// The sign-in steps before a second factor (spec SP6 4.3): start, password and single sign-on; the
// hidden "Check your email" is ./SentStep. Each is a <form> named by its h1, so focus entering it
// announces the step; `noValidate`, because the step checks its own fields and says why in its own words.

interface StepProps {
  c: SignInController
}

export function StartStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const f = useCredentialFields(c)
  const passwordButton = useRef<HTMLButtonElement>(null)
  const submitted = useRef(false)
  const hadPasskey = useRef(c.passkeysUsable)
  const form = useEntryFocus(c, () => (c.tenant.trim() === '' ? f.tenantRef.current : null) ?? f.emailRef.current)

  // A 501 on an SSO link keeps this step and removes the passkey button, which may have had focus.
  useEffect(() => {
    if (hadPasskey.current && !c.passkeysUsable) handFocusOn(passwordButton.current)
    hadPasskey.current = c.passkeysUsable
  }, [c.passkeysUsable])
  // A rate-limit wait disables the passkey button, which had focus if it was clicked.
  useEffect(() => {
    if (submitted.current && c.blockedUntil !== null) handFocusOn(f.emailRef.current)
  }, [c.blockedUntil, f.emailRef])

  const toPassword = () => c.goTo('password', 'login-with-password')
  // The primary button is the form's submit, so Enter does what it says (PF-30). Without passkeys
  // (an SSO link on such a browser) that is "Sign in with password".
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!c.passkeysUsable) return toPassword()
    if (!f.check()) return
    submitted.current = true
    void c.signInWithPasskey()
  }
  const toSso = () => {
    if (f.check({ tenantOnly: true })) c.goTo('sso', 'login-sso')
  }

  return (
    <form ref={form} aria-labelledby="login-start-title" noValidate onSubmit={submit} className="flex flex-col gap-6">
      <AuthStepHeading
        id="login-start-title"
        title={t('start.title')}
        lead={t(c.passkeysUsable ? 'start.lead' : 'start.lead_no_passkey')}
      />
      <StepAlert alert={c.alert} />
      <CredentialFields c={c} f={f} />
      <div className="flex flex-col gap-3">
        {c.passkeysUsable ? (
          <>
            <SubmitButton
              testId="login-passkey"
              focusName="login-passkey"
              pending={c.pending}
              blocked={c.blockedUntil !== null}
              icon={<Fingerprint aria-hidden="true" />}
            >
              {t('action.passkey')}
            </SubmitButton>
            <OrRule />
          </>
        ) : null}
        <StepButton
          ref={passwordButton}
          type={c.passkeysUsable ? 'button' : 'submit'}
          data-testid="login-with-password"
          data-focus="login-with-password"
          onClick={c.passkeysUsable ? toPassword : undefined}
        >
          <Lock aria-hidden="true" />
          {t('action.with_password')}
        </StepButton>
        {c.sso || can('auth.ssoDiscovery') ? (
          <StepButton data-testid="login-sso" data-focus="login-sso" onClick={toSso}>
            <Shield aria-hidden="true" />
            {t('action.sso')}
          </StepButton>
        ) : null}
      </div>
    </form>
  )
}

export function PasswordStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const f = useCredentialFields(c)
  const passwordId = useId()
  // Uncontrolled: the password lives in the input alone, never in React state, and is read once at
  // submit. Clearing it after a wrong one is a DOM write.
  const passwordRef = useRef<HTMLInputElement>(null)
  const [missing, setMissing] = useState(false)
  const submitted = useRef(false)
  const form = useEntryFocus(c, () => (isWorkEmail(c.email) ? passwordRef.current : f.emailRef.current))

  // After this step's own attempt: a wrong password is cleared and focused; a rate-limit wait
  // disables "Sign in", so focus moves off it to the password.
  useEffect(() => {
    const input = passwordRef.current
    if (!submitted.current || !c.alert || !input) return
    if (c.alert.kind === 'invalid') {
      input.value = ''
      input.focus()
    } else if (c.alert.kind === 'rate_limited') {
      handFocusOn(input)
    }
  }, [c.alert])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!f.check()) return
    const password = passwordRef.current?.value ?? ''
    if (password === '') {
      // An empty password can only fail, and a failure counts toward the account's lock. The error
      // is drawn before the focus moves, so the field is announced with it.
      flushSync(() => setMissing(true))
      passwordRef.current?.focus()
      return
    }
    submitted.current = true
    await c.signInWithPassword(password, () => {
      if (passwordRef.current) passwordRef.current.value = ''
    })
  }

  const missingId = `${passwordId}-missing`

  return (
    <form ref={form} aria-labelledby="login-password-title" noValidate onSubmit={submit} className="flex flex-col gap-6">
      <AuthStepHeading id="login-password-title" title={t('action.with_password')} lead={t('password.lead')} />
      <StepAlert alert={c.alert} />
      <CredentialFields c={c} f={f} />
      {/* "Forgot password?" is drawn in the label row but comes after the input in the DOM: Tab from
          the email goes to the password, so typing it and pressing Enter signs in (A I-2). */}
      <div className="grid grid-cols-[1fr_auto] items-center gap-x-3">
        <Label htmlFor={passwordId} className="col-start-1 row-start-1 mb-1.5">
          {t('field.password')}
        </Label>
        <div className="col-span-2 row-start-2">
          <PasswordInput
            ref={passwordRef}
            id={passwordId}
            name="password"
            autoComplete="current-password"
            capsLockWarning
            onChange={() => {
              setMissing(false)
              c.clearAlert()
            }}
            aria-invalid={missing || undefined}
            aria-describedby={missing ? missingId : undefined}
            className={missing ? 'h-10 border-destructive ring-[3px] ring-destructive/20' : 'h-10'}
          />
          {missing ? (
            <p id={missingId} className="mt-1.5 text-xs leading-4 text-destructive">
              {t('field.password_required')}
            </p>
          ) : null}
        </div>
        <Link
          to="/forgot-password"
          // The tenant goes along when it is one, so "Forgot password?" doesn't ask for it again.
          search={TENANT_SLUG_RE.test(c.tenant.trim()) ? { tenant: c.tenant.trim() } : {}}
          className={`col-start-2 row-start-1 mb-1.5 text-[13px] leading-4 text-muted-foreground ${AUTH_LINK}`}
        >
          {t('field.forgot')}
        </Link>
      </div>
      <Capable cap="auth.rememberMe">
        <RememberMe />
      </Capable>
      <div className="flex flex-col gap-3">
        <SubmitButton pending={c.pending} blocked={c.blockedUntil !== null}>
          {t('action.sign_in')}
        </SubmitButton>
        {c.passkeysUsable ? (
          // An explicit "use a passkey" lands on the passkey (seat A M-2), unless the tenant or the email
          // would stop it: then the start step's own entry focus finds that field.
          <StepButton
            variant="ghost"
            data-testid="login-use-passkey"
            onClick={() =>
              c.returnTo('start', TENANT_SLUG_RE.test(c.tenant.trim()) && isWorkEmail(c.email) ? 'login-passkey' : null)
            }
          >
            {t('action.use_passkey')}
          </StepButton>
        ) : c.sso && c.firstStep === 'start' ? (
          // An SSO link without passkeys: the start step still has SSO, so this step is not a dead end.
          <StepButton variant="ghost" data-testid="login-other-way" onClick={() => c.returnTo('start')}>
            {t('action.other_way')}
          </StepButton>
        ) : null}
        <Capable cap="auth.magicLink">
          <StepButton variant="ghost" data-focus="login-magic-link" onClick={() => c.goTo('sent', 'login-magic-link')}>
            {t('action.magic_link')}
          </StepButton>
        </Capable>
      </div>
    </form>
  )
}

export function SsoStep({ c }: StepProps) {
  const { t } = useTranslation('auth')
  const go = useRef<HTMLButtonElement>(null)
  const form = useEntryFocus(c, () => go.current)

  return (
    <form
      ref={form}
      aria-labelledby="login-sso-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        c.continueWithSso()
      }}
      className="flex flex-col gap-6"
    >
      <AuthStepHeading id="login-sso-title" title={t('sso.title')} lead={t('sso.lead')} />
      <StepAlert alert={c.alert} />
      <div className="flex gap-2.5 rounded-[10px] border bg-muted p-3 text-[13px] leading-[19px] text-foreground">
        <ShieldCheck aria-hidden="true" className="mt-px h-4 w-4 shrink-0 text-muted-foreground" />
        <p>
          <Trans
            i18nKey="auth:sso.note"
            values={{ tenant: c.tenant.trim() }}
            components={[<bdi key="tenant" dir="ltr" className="font-semibold" />]}
          />
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <StepButton ref={go} type="submit" variant="default" data-testid="login-sso-continue">
          {t('action.continue_sso')}
        </StepButton>
        <StepButton variant="ghost" data-testid="login-other-way" onClick={() => c.returnTo('start')}>
          {t('action.other_way')}
        </StepButton>
      </div>
    </form>
  )
}
