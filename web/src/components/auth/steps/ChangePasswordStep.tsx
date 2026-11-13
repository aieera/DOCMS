import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { AuthAlert } from '@/components/auth/AuthAlert'
import { AuthStepHeading } from '@/components/auth/AuthStepHeading'
import { NewPasswordFields } from '@/components/auth/NewPasswordFields'
import { useNewPassword } from '@/components/auth/useNewPassword'
import { usePublicPasswordPolicy } from '@/hooks/usePublicPasswordPolicy'
import type { SignInController } from '../useSignIn'
import { SubmitButton } from '../SubmitButton'
import { BackButton, StepAlert, StepButton } from './CredentialFields'

// "Choose a new password" (spec §6): the step after a sign-in whose password an administrator set,
// reached from any of the ways in (password, a second factor, a passkey) before a session exists.
// Like the steps beside it, it is a <form> named by its h1, and the machine (useSignIn) holds the
// change token and talks to the server; the field checks, the rules shown and the focus follow the
// reset page (ResetSteps). The rules are those of the tenant that is signing in, the default ones
// until they arrive. A 401 means the token is gone (expired, used, or burned by five refusals): the
// fields have nothing left to send, so they give way to "Sign in again".
const HEADING_ID = 'change-password-title'

export function ChangePasswordStep({ c }: { c: SignInController }) {
  const { t } = useTranslation('auth')
  const policy = usePublicPasswordPolicy(c.tenant.trim() || null)
  // A refusal of the page's own, before anything is sent: the reset page's sentence.
  const [refusedHere, setRefusedHere] = useState(false)
  const pw = useNewPassword(() => {
    setRefusedHere(false)
    c.clearAlert()
  }, policy)
  const again = useRef<HTMLButtonElement>(null)
  const expired = c.alert?.kind === 'change_expired'

  // The way on exists only once the alert has rendered in the form's place, hence an effect.
  useEffect(() => {
    if (expired) again.current?.focus()
  }, [expired])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setRefusedHere(false)
    if (!pw.check(() => setRefusedHere(true))) return
    // The server's refusal marks the field once its alert is drawn; any other failure hands the
    // focus back to it, so a rate-limit wait (which disables the submit) cannot drop it to <body>.
    if ((await c.changePassword(pw.password, pw.refused)) === 'error') pw.focusPassword()
  }

  return (
    <form
      aria-labelledby={HEADING_ID}
      noValidate
      onSubmit={onSubmit}
      data-testid="change-password"
      className="flex flex-col gap-6"
    >
      <AuthStepHeading id={HEADING_ID} title={t('change.title')} lead={expired ? undefined : t('change.lead')} />
      {c.alert ? (
        <StepAlert alert={c.alert} />
      ) : refusedHere ? (
        <AuthAlert>{t('error.password_policy')}</AuthAlert>
      ) : null}
      {expired ? (
        <StepButton
          ref={again}
          variant="default"
          data-testid="change-sign-in-again"
          onClick={() => c.returnTo('password')}
        >
          {t('change.sign_in_again')}
        </StepButton>
      ) : (
        <>
          <div className="flex flex-col gap-4">
            <NewPasswordFields {...pw.fields} />
          </div>
          <div className="flex flex-col gap-3">
            <SubmitButton pending={c.pending} blocked={c.blockedUntil !== null}>
              {t('change.submit')}
            </SubmitButton>
            <BackButton onClick={c.back} held={c.pending} />
          </div>
        </>
      )}
    </form>
  )
}
