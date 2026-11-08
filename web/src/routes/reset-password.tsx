import { useEffect, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { AskAdminState } from '@/components/auth/AuthLinkStates'
import { ResetForm, ResetInvalid } from '@/components/auth/steps/ResetSteps'
import { AuthShell } from '@/components/layout/auth-shell'
import { can } from '@/lib/capabilities'

interface ResetSearch {
  token?: string
}

function ResetPasswordPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const [token] = useState(() => (search.token ?? '').trim())

  // PF-26: the token is read once and kept in state. It leaves the address bar and this history
  // entry at once, on every branch below, so nothing else can pick it up from the URL.
  useEffect(() => {
    if (search.token !== undefined) void navigate({ to: '/reset-password', search: {}, replace: true })
  }, [search.token, navigate])

  if (!can('auth.passwordReset')) {
    return (
      <AuthShell stepKey="forgot">
        <AskAdminState />
      </AuthShell>
    )
  }
  if (token === '') {
    return (
      <AuthShell stepKey="reset-invalid">
        <ResetInvalid />
      </AuthShell>
    )
  }
  return (
    <AuthShell stepKey="reset">
      <ResetForm token={token} />
    </AuthShell>
  )
}

export const Route = createFileRoute('/reset-password')({
  component: ResetPasswordPage,
  validateSearch: (s: Record<string, unknown>): ResetSearch => ({
    token: typeof s.token === 'string' ? s.token : undefined,
  }),
})
