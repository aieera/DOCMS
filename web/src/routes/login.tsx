import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { AuthShell } from '@/components/layout/auth-shell'
import { PasswordStep, SsoStep, StartStep } from '@/components/auth/steps/CredentialSteps'
import { SentStep } from '@/components/auth/steps/SentStep'
import { MfaPickerStep, MfaRecoveryStep, MfaVerifyStep } from '@/components/auth/steps/MfaSteps'
import { ChangePasswordStep } from '@/components/auth/steps/ChangePasswordStep'
import { useSignIn } from '@/components/auth/useSignIn'
import { useAuthStore } from '@/store/authStore'
import { safeRedirectPath } from '@/lib/safeRedirect'
import { tenantFromSearch } from '@/lib/tenantHint'
import type { LoginSearch } from '@/components/auth/signInTypes'

// The sign-in page: the step machine (useSignIn) drawn by the step views. DEF-09: no sign-up link
// anywhere; accounts come from invitations, SSO/SCIM or admins, never self-service.
function LoginPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const authLogin = useAuthStore((s) => s.login)
  const [resent, setResent] = useState(false)
  const c = useSignIn({
    search,
    onSignedIn: (user, tenantId) => {
      authLogin(user, tenantId)
      // L-12: validated when the link was parsed, and again here, where it is used.
      const back = safeRedirectPath(search.redirect)
      if (back) window.location.assign(back)
      else void navigate({ to: '/' })
    },
  })

  return (
    <AuthShell stepKey={c.step}>
      {c.step === 'start' ? <StartStep c={c} /> : null}
      {c.step === 'password' ? <PasswordStep c={c} /> : null}
      {c.step === 'sso' ? <SsoStep c={c} /> : null}
      {c.step === 'sent' ? (
        <SentStep
          email={c.email.trim()}
          tenant={c.tenant.trim()}
          resent={resent}
          onResend={() => setResent(true)}
          onDifferentEmail={c.back}
          onPassword={() => c.goTo('password')}
        />
      ) : null}
      {c.step === 'mfa-picker' ? <MfaPickerStep c={c} /> : null}
      {c.step === 'mfa-verify' ? <MfaVerifyStep c={c} /> : null}
      {c.step === 'mfa-recovery' ? <MfaRecoveryStep c={c} /> : null}
      {c.step === 'change-password' ? <ChangePasswordStep c={c} /> : null}
    </AuthShell>
  )
}

// What a sign-in link may carry. Each field is checked here, before any component reads it, and a
// value that fails is dropped rather than repaired. None of them makes the page do anything by itself:
// `tenant` fills the field, `sso` only says which single sign-on button to offer, and the visitor
// still has to click it.

export const Route = createFileRoute('/login')({
  // L-12: ?redirect= (sent by the auth guard and the IRM viewer) is kept
  // only when it is a same-origin relative path.
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: safeRedirectPath(search.redirect),
    // Pre-fill hint only (e.g. forwarded from the retired /register); the one slug pattern (PF-16).
    tenant: tenantFromSearch(search.tenant),
    sso: search.sso === 'saml' || search.sso === 'oidc' ? search.sso : undefined,
  }),
  component: LoginPage,
})
