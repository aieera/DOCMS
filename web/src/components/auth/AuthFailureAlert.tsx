import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import { AuthAlert } from './AuthAlert'
import type { AuthFailure } from './useAuthRequest'

// The alert for a failed invite or password-reset request. `error.server` and `error.rate_limited`
// speak of signing in, which these pages are not doing, so they read their own two sentences. The
// message is always ours: the server's text is never shown. A kind these routes cannot answer with
// reads as the generic failure. `children` go on a line of their own under the message.
function message(t: TFunction<'auth'>, { kind, count }: AuthFailure): string {
  switch (kind) {
    case 'rate_limited':
      return t('error.too_many', { count })
    case 'network':
    case 'password_policy':
    case 'reset_expired':
      return t(`error.${kind}`)
    default:
      return t('error.request_failed')
  }
}

export function AuthFailureAlert({ failure, children }: { failure: AuthFailure; children?: ReactNode }) {
  const { t } = useTranslation('auth')
  return (
    <AuthAlert reference={failure.reference}>
      {message(t, failure)}
      {children ? <div className="mt-1">{children}</div> : null}
    </AuthAlert>
  )
}
