import { useEffect, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Trans, useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'

import { acceptInvite } from '@/api/auth'
import { AuthFailureAlert } from '@/components/auth/AuthFailureAlert'
import { AuthTextLink, BackToSignIn, InvalidLinkState } from '@/components/auth/AuthLinkStates'
import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { SubmitButton } from '@/components/auth/SubmitButton'
import { NewPasswordFields } from '@/components/auth/NewPasswordFields'
import { TenantField } from '@/components/auth/TenantField'
import { useAuthRequest } from '@/components/auth/useAuthRequest'
import { useNewPassword } from '@/components/auth/useNewPassword'
import { usePublicPasswordPolicy } from '@/hooks/usePublicPasswordPolicy'

// The three steps of /accept-invite, each the content of its AuthShell card. One heading id: only
// one step is on screen at a time.
const HEADING_ID = 'invite-title'
const HAND_OFF_MS = 1500

export function InviteForm({
  tenant,
  token,
  onStep,
}: {
  tenant: string
  token: string
  onStep: (step: 'invalid' | 'done') => void
}) {
  const { t } = useTranslation('auth')
  const { pending, blocked, failure, send, clearFailure, refuse } = useAuthRequest('invite')
  const policy = usePublicPasswordPolicy(tenant)
  const pw = useNewPassword(clearFailure, policy)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pw.check(() => refuse('password_policy'))) return
    const outcome = await send(() => acceptInvite(tenant, token, pw.password))
    if (outcome === 'ok') onStep('done')
    else if (outcome === 'invite_invalid') onStep('invalid')
    else if (outcome === 'password_policy') pw.refused()
    // Every other failure: back to the password, never <body>.
    else if (outcome !== 'busy') pw.focusPassword()
  }

  return (
    <>
      <form aria-labelledby={HEADING_ID} noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
        <AuthStepHeading id={HEADING_ID} title={t('invite.title')} lead={t('invite.lead')} />
        {failure ? <AuthFailureAlert failure={failure} /> : null}
        <div className="flex flex-col gap-4">
          {/* The slug is a fact about the link, so it cannot be changed here. */}
          <TenantField value={tenant} onChange={() => {}} initiallyLocked changeable={false} />
          <NewPasswordFields {...pw.fields} />
        </div>
        <SubmitButton pending={pending} blocked={blocked}>
          {t('invite.submit')}
        </SubmitButton>
      </form>
      <p className="text-sm text-muted-foreground">
        <Trans i18nKey="auth:invite.already_active" components={[<AuthTextLink key="sign-in" to="/login" />]} />
      </p>
    </>
  )
}

/** "Account activated", then sign-in on the same tenant after 1500 ms, in place of this entry; the hand-off dies with the step. */
export function InviteDone({ tenant }: { tenant: string }) {
  const { t } = useTranslation('auth')
  const navigate = useNavigate()

  useEffect(() => {
    document.getElementById(HEADING_ID)?.focus()
    const handOff = window.setTimeout(() => {
      // replace: Back from sign-in skips a form whose link is now used up.
      void navigate({ to: '/login', search: { tenant }, replace: true })
    }, HAND_OFF_MS)
    return () => window.clearTimeout(handOff)
  }, [navigate, tenant])

  return (
    <>
      <AuthStepHeading id={HEADING_ID} title={t('invite.done_title')} lead={t('invite.done_lead')} />
      <div className="flex flex-col items-center gap-3 rounded-lg border border-success/30 bg-success/10 p-6 text-center">
        <span
          aria-hidden="true"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-success/20 text-success"
        >
          <Check className="h-5 w-5" />
        </span>
        <p className="text-sm text-muted-foreground">{t('invite.done_body')}</p>
      </div>
    </>
  )
}

/**
 * One state for a link that never worked and one the server refused (PF-4), so it tells neither
 * apart. PF-17: the server has no resend and answers 409 to a new invitation for the same address,
 * so this promises neither. Links live 72 hours (admin.go:196). `afterSubmit`: the server refused the
 * link, so this step replaced the form and takes the focus.
 */
export function InviteInvalid({ afterSubmit }: { afterSubmit: boolean }) {
  const { t } = useTranslation('auth')
  return (
    <InvalidLinkState
      id={HEADING_ID}
      focusHeading={afterSubmit}
      title={t('invite.invalid_title')}
      lead={t('error.invite_invalid')}
      note={t('invite.invalid_note')}
    >
      <BackToSignIn />
    </InvalidLinkState>
  )
}
