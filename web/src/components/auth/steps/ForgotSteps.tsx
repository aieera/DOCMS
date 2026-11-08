import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { forgotPassword } from '@/api/auth'
import { AuthFailureAlert } from '@/components/auth/AuthFailureAlert'
import { BackToSignIn } from '@/components/auth/AuthLinkStates'
import { AuthSentLayout } from '@/components/auth/AuthSentLayout'
import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { SubmitButton } from '@/components/auth/SubmitButton'
import { EmailField } from '@/components/auth/EmailField'
import { TenantField } from '@/components/auth/TenantField'
import { useAuthRequest } from '@/components/auth/useAuthRequest'
import { resolveInitialTenant } from '@/lib/lastTenant'
import { useCredentialFields } from './useCredentialFields'

// The two steps of /forgot-password while `auth.passwordReset` is on, each the content of its
// AuthShell card. The tenant starts as the one sign-in sent (`?tenant=`), the device's last one or
// the deployment's default; this page writes nothing to storage, since nothing here proves the slug
// right.
const HEADING_ID = 'forgot-title'

export function ForgotForm({ linkTenant, onSent }: { linkTenant?: string; onSent: () => void }) {
  const { t } = useTranslation('auth')
  // The tenant sign-in had (A M-7), else this device's last one, else the deployment's default.
  const [start] = useState(() => resolveInitialTenant(linkTenant))
  const [tenant, setTenant] = useState(start.slug)
  const [email, setEmail] = useState('')
  // Sign-in's checks: the error drawn before the focus moves (flushSync), so it is announced with it.
  const f = useCredentialFields({ tenant, email })
  const { pending, blocked, failure, send, clearFailure } = useAuthRequest('reset')

  // The tenant input when it is showing; a locked chip has none, so the email.
  useEffect(() => {
    ;(f.tenantRef.current ?? f.emailRef.current)?.focus()
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!f.check()) return
    const outcome = await send(() => forgotPassword(tenant.trim(), email.trim()))
    if (outcome === 'ok') onSent()
    else if (outcome !== 'busy') f.emailRef.current?.focus()
  }

  return (
    <form aria-labelledby={HEADING_ID} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <AuthStepHeading id={HEADING_ID} title={t('forgot.title')} lead={t('forgot.lead')} />
      {failure ? <AuthFailureAlert failure={failure} /> : null}
      <div className="flex flex-col gap-4">
        <TenantField
          value={tenant}
          onChange={(value) => {
            setTenant(value)
            clearFailure()
          }}
          initiallyLocked={start.slug !== ''}
          error={f.tenantInvalid ? t('field.tenant_invalid') : null}
          inputRef={f.tenantRef}
        />
        <EmailField
          value={email}
          onChange={(value) => {
            setEmail(value)
            clearFailure()
          }}
          onBlur={f.flagEmailIfTyped}
          invalid={f.emailInvalid}
          inputRef={f.emailRef}
        />
      </div>
      <SubmitButton pending={pending} blocked={blocked}>
        {t('forgot.submit')}
      </SubmitButton>
      <BackToSignIn />
    </form>
  )
}

// The server's sentence (handler/password_reset.go:17) in the catalogue: it answers the same 200
// whether or not the address has an account, so this step must not imply that it has (PF-25).
export function ForgotSent() {
  const { t } = useTranslation('auth')
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  return (
    <AuthSentLayout title={t('sent.title')} headingRef={headingRef} actions={<BackToSignIn />}>
      <p>{t('forgot.sent_body')}</p>
    </AuthSentLayout>
  )
}
