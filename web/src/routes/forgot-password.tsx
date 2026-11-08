import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'

import { AskAdminState } from '@/components/auth/AuthLinkStates'
import { ForgotForm, ForgotSent } from '@/components/auth/steps/ForgotSteps'
import { AuthShell } from '@/components/layout/auth-shell'
import { can } from '@/lib/capabilities'
import { tenantFromSearch } from '@/lib/tenantHint'

function ForgotPasswordPage() {
  const { tenant } = Route.useSearch()
  const [sent, setSent] = useState(false)
  if (!can('auth.passwordReset')) {
    return (
      <AuthShell stepKey="forgot">
        <AskAdminState />
      </AuthShell>
    )
  }
  return (
    <AuthShell stepKey={sent ? 'forgot-sent' : 'forgot'}>
      {sent ? <ForgotSent /> : <ForgotForm linkTenant={tenant} onSent={() => setSent(true)} />}
    </AuthShell>
  )
}

export const Route = createFileRoute('/forgot-password')({
  component: ForgotPasswordPage,
  // The tenant sign-in had, so it isn't typed twice (A M-7): the one slug rule, as on sign-in.
  validateSearch: (s: Record<string, unknown>): { tenant?: string } => ({ tenant: tenantFromSearch(s.tenant) }),
})
