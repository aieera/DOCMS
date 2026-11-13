import { forwardRef, useEffect, type ReactNode } from 'react'
import { Link, useCanGoBack } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AlertCircle } from 'lucide-react'

import { AUTH_LINK } from './authLink'
import { AuthStepHeading } from './AuthStepHeading'

// The small pieces the invite, forgot and reset pages share. Each renders inside AuthShell.

/** A link in a sign-in page's text: underlined, because in a sentence colour alone would not show it. */
export const AuthTextLink = forwardRef<
  HTMLAnchorElement,
  { to: '/login' | '/forgot-password'; children?: ReactNode }
>(({ to, children }, ref) => (
  <Link
    ref={ref}
    to={to}
    className={`font-medium text-foreground ${AUTH_LINK}`}
  >
    {children}
  </Link>
))
AuthTextLink.displayName = 'AuthTextLink'

export function BackToSignIn() {
  const { t } = useTranslation('auth')
  return (
    <p className="text-sm">
      <AuthTextLink to="/login">{t('forgot.back')}</AuthTextLink>
    </p>
  )
}

/**
 * A link that cannot work: the heading, a line saying how long such links last, and the way on. With
 * `focusHeading` (the state replaced a form the reader was in) the heading takes the focus, never
 * <body>; on arrival the page is simply read from the top, with no focus ring drawn on it.
 */
export function InvalidLinkState({
  id,
  title,
  lead,
  note,
  focusHeading = false,
  children,
}: {
  id: string
  title: string
  lead: string
  note: string
  focusHeading?: boolean
  children: ReactNode
}) {
  useEffect(() => {
    if (focusHeading) document.getElementById(id)?.focus()
  }, [id, focusHeading])
  return (
    <>
      <AuthStepHeading id={id} title={title} lead={lead} />
      <div className="flex flex-col items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-6 text-center">
        <span
          aria-hidden="true"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive/10 text-destructive"
        >
          <AlertCircle className="h-5 w-5" />
        </span>
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      {children}
    </>
  )
}

/**
 * What the forgot page shows while `auth.passwordReset` is off: nothing emails a reset link yet
 * (BB-604), so no form. PF-17: "ask for help" is all this may say: it names no way of its own, since
 * what resets a password is an administrator's action. (The reset page is not gated: the link an
 * administrator hands over opens it.)
 */
export function AskAdminState() {
  const { t } = useTranslation('auth')
  // Reached from inside the app ("Forgot password?" on sign-in), the link that held the focus went
  // with its page, so the heading takes it, never <body>; `:focus-visible` keeps a mouse arrival
  // free of the ring. A fresh load (a typed address, a link from mail) starts at the top as usual.
  const inApp = useCanGoBack()
  useEffect(() => {
    if (inApp) document.getElementById('forgot-title')?.focus()
  }, [inApp])
  return (
    <>
      <AuthStepHeading id="forgot-title" title={t('forgot.title')} lead={t('forgot.ask_admin')} />
      <BackToSignIn />
    </>
  )
}
