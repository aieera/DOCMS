import { useEffect, useRef } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'

import { AuthSentLayout } from '@/components/auth/AuthSentLayout'
import { AUTH_LINK } from '../authLink'
import { StepButton } from './CredentialFields'

export interface SentStepProps {
  email: string
  tenant: string
  resent: boolean
  onResend(): void
  onDifferentEmail(): void
  onPassword(): void
}

// Behind `auth.magicLink` (BB-601): no emailed link exists yet, so nothing reaches this step today.
// Its sentence says a link was sent, so it is for sign-in only; forgot-password composes the layout
// with its own words (PF-25).
export function SentStep({ email, tenant, resent, onResend, onDifferentEmail, onPassword }: SentStepProps) {
  const { t } = useTranslation('auth')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const strong = 'font-medium text-foreground'

  return (
    <form aria-labelledby="login-sent-title" noValidate onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-6">
      <AuthSentLayout
        title={t('sent.title')}
        headingId="login-sent-title"
        headingRef={heading}
        actions={
          <>
            <StepButton onClick={onResend}>{t('action.resend')}</StepButton>
            <StepButton variant="ghost" onClick={onDifferentEmail}>
              {t('action.different_email')}
            </StepButton>
          </>
        }
      >
        <p>
          <Trans
            i18nKey="auth:sent.body"
            values={{ email, tenant }}
            components={[<bdi key="email" dir="ltr" className={strong} />, <bdi key="tenant" dir="ltr" className={strong} />]}
          />
        </p>
        {/* Always present, so the note is announced when it is inserted. */}
        <div aria-live="polite">
          {resent ? (
            <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-[13px] text-foreground">
              <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-chart-2" />
              {t('sent.resent')}
            </p>
          ) : null}
        </div>
      </AuthSentLayout>
      <p className="text-[13px] text-muted-foreground">
        <Trans
          i18nKey="auth:sent.rather_password"
          components={[<button key="password" type="button" onClick={onPassword} className={`text-foreground ${AUTH_LINK}`} />]}
        />
      </p>
    </form>
  )
}
