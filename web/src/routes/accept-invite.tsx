import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'

import { InviteDone, InviteForm, InviteInvalid } from '@/components/auth/steps/InviteSteps'
import { AuthShell } from '@/components/layout/auth-shell'
import { tenantFromSearch } from '@/lib/tenantHint'

interface InviteSearch {
  tenant?: string
  token?: string
}

type Step = 'form' | 'invalid' | 'done'

function AcceptInvitePage() {
  const search = Route.useSearch()
  const tenant = search.tenant ?? ''
  const token = (search.token ?? '').trim()
  const [firstStep] = useState<Step>(tenant !== '' && token !== '' ? 'form' : 'invalid')
  const [step, setStep] = useState<Step>(firstStep)

  return (
    <AuthShell stepKey={step === 'form' ? 'invite' : `invite-${step}`}>
      {step === 'form' ? <InviteForm tenant={tenant} token={token} onStep={setStep} /> : null}
      {step === 'done' ? <InviteDone tenant={tenant} /> : null}
      {step === 'invalid' ? <InviteInvalid afterSubmit={firstStep === 'form'} /> : null}
    </AuthShell>
  )
}

export const Route = createFileRoute('/accept-invite')({
  component: AcceptInvitePage,
  validateSearch: (s: Record<string, unknown>): InviteSearch => ({
    // The one slug rule (PF-16), on the router's JSON-parsed value, as sign-in reads it. A value that
    // fails is dropped, and the page shows the invalid link.
    tenant: tenantFromSearch(s.tenant),
    token: typeof s.token === 'string' ? s.token : undefined,
  }),
})
