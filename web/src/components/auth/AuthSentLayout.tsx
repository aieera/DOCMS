import { useId, type ReactNode, type Ref } from 'react'
import { Mail } from 'lucide-react'

import { AuthStepHeading } from './AuthStepHeading'

// The layout of a "we sent you a link" step: the Mail tile, the h1, the caller's body, then the
// caller's actions. It carries no copy of its own. Sign-in's "Check your email" and the forgot
// password page's "If an account is registered with this email..." (PF-25) both compose it with
// their own words: forgot-password must never say "We sent", since that would tell a visitor
// that the address has an account.
//
// The h1 is AuthStepHeading's (the page's one h1, focusable from code), so the two read as one
// family. `headingId` lets the step's <form aria-labelledby> name itself from it; `headingRef` lets
// the step's focus logic reach it.
export interface AuthSentLayoutProps {
  title: string
  children: ReactNode
  actions?: ReactNode
  headingId?: string
  headingRef?: Ref<HTMLHeadingElement>
}

export function AuthSentLayout({ title, children, actions, headingId, headingRef }: AuthSentLayoutProps) {
  const fallbackId = useId()
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div
          data-testid="auth-sent-icon"
          aria-hidden="true"
          className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-foreground"
        >
          <Mail className="h-6 w-6" />
        </div>
        <AuthStepHeading id={headingId ?? fallbackId} title={title} headingRef={headingRef} />
        <div className="mt-1.5 flex flex-col gap-3 text-sm text-muted-foreground">{children}</div>
      </div>
      {actions ? <div className="flex flex-col gap-3">{actions}</div> : null}
    </div>
  )
}
