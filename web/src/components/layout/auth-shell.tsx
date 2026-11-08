import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { AUTH_LINK } from '@/components/auth/authLink'
import { AuthPanel } from '@/components/auth/AuthPanel'
import { LanguageSelector } from '@/components/shared/LanguageSelector'
import { BrandMark } from './brand-mark'
import { ThemeToggle } from './theme-toggle'

interface AuthShellProps {
  /**
   * Identifies the current step of a multi-step flow. Changing it re-mounts the card, so each step
   * starts fresh: no state from the previous step's subtree carries over, and the step's own focus
   * logic runs again. Presentational only: it never drives which step renders. Also the card's
   * `data-step`.
   */
  stepKey: string
  /** The step: its heading (an AuthStepHeading, the page's one h1) and everything under it. */
  children: ReactNode
}


// A deployment's own address, or nothing: unset, empty and blank all read as "not configured".
function configured(url: string | undefined): string | undefined {
  const trimmed = url?.trim()
  return trimmed ? trimmed : undefined
}

/**
 * Shell used by every unauthenticated route (sign-in, accept invite, forgot password): two panes
 * from 961px, the form column and the product panel, and the form column alone below that.
 *
 * DOM order is `<main>` then `<aside>`, so Tab and screen readers reach the form first; from 961px
 * the grid draws the panel first, at the inline start. The main landmark holds a top bar (the
 * brand where the panel is hidden, the language and theme controls always), the step card, and a
 * footer. Same tokens as the signed-in app, and nothing animates.
 */
export function AuthShell({ stepKey, children }: AuthShellProps) {
  const { ready } = useTranslation('auth')
  // Read when drawn, not at import: the deployment's values, never a built-in link.
  const termsUrl = configured(import.meta.env.VITE_TERMS_URL)
  const privacyUrl = configured(import.meta.env.VITE_PRIVACY_URL)

  return (
    <div className="min-h-dvh bg-background text-foreground min-[961px]:grid min-[961px]:grid-cols-2">
      <main className="flex min-h-dvh flex-col">
        <div data-testid="auth-topbar" className="flex items-center gap-4 px-5 py-4">
          <span className="flex items-center gap-2 min-[961px]:hidden">
            <BrandMark size={32} />
            <span className="text-sm font-semibold">SeDoc</span>
          </span>
          <div className="ms-auto flex items-center gap-1">
            <LanguageSelector />
            <ThemeToggle />
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center p-6 max-[960px]:p-4">
          <div className="flex w-full max-w-[380px] flex-col gap-6">
            <div
              key={stepKey}
              data-testid="auth-card"
              data-step={stepKey}
              aria-busy={ready ? undefined : true}
              className="flex flex-col gap-6"
            >
              {ready ? children : null}
            </div>
            {ready ? <AuthFooter termsUrl={termsUrl} privacyUrl={privacyUrl} /> : null}
          </div>
        </div>
      </main>

      <AuthPanel className="hidden min-[961px]:flex min-[961px]:order-first" />
    </div>
  )
}

// "Need access?" always (accounts come from invitations, SSO/SCIM or admins: DEF-09, so there is no
// "Create an account"), and the terms line only when the deployment configures both pages. Those two
// pages live elsewhere, and `Referrer-Policy` is set at the edge (nginx, Kong), not by every host this
// bundle can be served from, so each link refuses to send an opener or a referrer (PF-26).
function AuthFooter({ termsUrl, privacyUrl }: { termsUrl?: string; privacyUrl?: string }) {
  const { t } = useTranslation('auth')
  return (
    <div className="flex flex-col gap-2.5 border-t border-border pt-5">
      <p className="text-sm text-muted-foreground">{t('panel.need_access')}</p>
      {termsUrl && privacyUrl ? (
        <p className="text-xs leading-[18px] text-muted-foreground">
          <Trans
            i18nKey="footer.terms"
            ns="auth"
            components={[
              <a key="terms" href={termsUrl} target="_blank" rel="noopener noreferrer" className={AUTH_LINK} />,
              <a key="privacy" href={privacyUrl} target="_blank" rel="noopener noreferrer" className={AUTH_LINK} />,
            ]}
          />
        </p>
      ) : null}
    </div>
  )
}
