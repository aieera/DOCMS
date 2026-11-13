import { useEffect, useRef, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { resetPassword } from '@/api/auth'
import { AuthFailureAlert } from '@/components/auth/AuthFailureAlert'
import { AuthTextLink, BackToSignIn, InvalidLinkState } from '@/components/auth/AuthLinkStates'
import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { SubmitButton } from '@/components/auth/SubmitButton'
import { NewPasswordFields } from '@/components/auth/NewPasswordFields'
import { useAuthRequest } from '@/components/auth/useAuthRequest'
import { useNewPassword } from '@/components/auth/useNewPassword'
import { usePublicPasswordPolicy } from '@/hooks/usePublicPasswordPolicy'
import { tenantOfResetToken } from '@/lib/tenantHint'

// The steps of /reset-password, each the content of its AuthShell
// card. A 410 (used or expired) and a 401 (unknown token) read the same: a dead link (PF-4). The rules
// shown are those of the tenant the token names (its id leads it), the default ones until they arrive.
const HEADING_ID = 'reset-title'

export function ResetForm({ token }: { token: string }) {
  const { t } = useTranslation('auth')
  const navigate = useNavigate()
  const requestNewRef = useRef<HTMLAnchorElement>(null)
  const { pending, blocked, failure, send, clearFailure, refuse } = useAuthRequest('reset')
  const policy = usePublicPasswordPolicy(tenantOfResetToken(token))
  const pw = useNewPassword(clearFailure, policy)
  const expired = failure?.kind === 'reset_expired'

  // The link can't work again, so the way on is the next thing to reach. It exists only once the
  // alert has rendered, hence an effect.
  useEffect(() => {
    if (expired) requestNewRef.current?.focus()
  }, [expired])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pw.check(() => refuse('password_policy'))) return
    const outcome = await send(() => resetPassword(token, pw.password))
    // replace: Back from sign-in must not land on a form whose link is now used up.
    if (outcome === 'ok') void navigate({ to: '/login', replace: true })
    else if (outcome === 'password_policy') pw.refused()
    else if (outcome !== 'busy' && outcome !== 'reset_expired') pw.focusPassword()
  }

  return (
    <form aria-labelledby={HEADING_ID} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <AuthStepHeading id={HEADING_ID} title={t('reset.title')} lead={t('reset.lead')} />
      {failure ? (
        <AuthFailureAlert failure={failure}>
          {expired ? (
            <AuthTextLink ref={requestNewRef} to="/forgot-password">
              {t('reset.request_new')}
            </AuthTextLink>
          ) : null}
        </AuthFailureAlert>
      ) : null}
      <div className="flex flex-col gap-4">
        <NewPasswordFields {...pw.fields} />
      </div>
      <SubmitButton pending={pending} blocked={blocked}>
        {t('reset.submit')}
      </SubmitButton>
      <BackToSignIn />
    </form>
  )
}

/** No token in the link: nothing to send, so the way to a new link. */
export function ResetInvalid() {
  const { t } = useTranslation('auth')
  return (
    <InvalidLinkState
      id={HEADING_ID}
      title={t('reset.invalid_title')}
      lead={t('reset.invalid_lead')}
      note={t('reset.invalid_note')}
    >
      <p className="text-sm">
        <AuthTextLink to="/forgot-password">{t('reset.request_new')}</AuthTextLink>
      </p>
      <BackToSignIn />
    </InvalidLinkState>
  )
}
