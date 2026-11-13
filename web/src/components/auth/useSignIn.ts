// The sign-in page's state machine (spec SP6 4.3): which step shows, the tenant and email typed so
// far, and what the last attempt said. The step views (./steps) draw it and check their own fields;
// this hook only talks to the server and moves between steps.
//
// Every success goes through one chokepoint, `finishSignIn`: `finalizeLoginResult` (H-1: no session
// without a tenant id), then the device's last tenant, then the page's `onSignedIn`. Every failure is
// one `SignInAlert`, a `classifyAuthError` kind the step renders through `t()`; the API calls are
// silent, so nothing else reports it (SD-08). Never log an error here: an axios error's `config.data`
// holds the password (PF-44). The second factor is ./useMfaChallenge, on the steps and guard lent here.
//
// A user whose password an administrator set (spec §6) is answered, by every sign-in route, with a
// token instead of a session. That answer is never a success: `holdForPasswordChange` opens the
// "Choose a new password" step on it, and only `changePassword` ends in `finishHeld`. The token lives
// in a ref while that step shows, and goes when it does; it is never put in an address or in storage.
import { useEffect, useRef, useState } from 'react'

import { changeRequiredPassword, login, type PasswordChangeOutcome } from '@/api/auth'
import { isWebAuthnSupported, loginWithPasskey } from '@/api/webauthn'
import { authReference, classifyAuthError, retryAfterSeconds, type AuthErrorKind, type AuthFlow } from '@/lib/authErrors'
import { finalizeLoginResult } from '@/lib/finalizeLogin'
import { resolveInitialTenant, setLastTenant, type TenantSource } from '@/lib/lastTenant'
import { TENANT_SLUG_RE, tenantHint } from '@/lib/tenantHint'
import type { User } from '@/types/api'
import type { SignInAlert, SignInController, SignInStep, UseSignInParams } from './signInTypes'
import { useAttemptGuard } from './useAttemptGuard'
import { MFA_STEPS, useMfaChallenge } from './useMfaChallenge'

export type { MethodOption, SignInAlert, SignInController, SignInStep, UseSignInParams } from './signInTypes'

interface TrailEntry {
  step: SignInStep
  opener: string | null
}

// A rate-limit message stays while its wait runs, even across an edit or a step change: without it
// the disabled button would have no reason beside it. The wait's end clears it.
const keepRateLimit = (a: SignInAlert | null) => (a?.kind === 'rate_limited' ? a : null)

export function useSignIn({ search, onSignedIn, now = Date.now }: UseSignInParams): SignInController {
  // Read once: the link, then this device's last sign-in, then the deployment's default.
  const [initial] = useState(() => resolveInitialTenant(search.tenant))
  const [tenant, setTenantValue] = useState(initial.slug)
  const [tenantSource, setTenantSource] = useState<TenantSource>(initial.source)
  const [email, setEmailValue] = useState('')
  // jsdom and old browsers leave `isSecureContext` undefined: only an explicit false is insecure.
  const [webAuthn] = useState(() => isWebAuthnSupported() && window.isSecureContext !== false)
  const [passkeyOff, setPasskeyOff] = useState(false)
  const passkeysUsable = webAuthn && !passkeyOff
  // From the link only, and only beside a tenant the link names (spec SP6 3).
  const sso = search.sso && tenantHint(search.tenant) ? search.sso : null
  const firstStep = passkeysUsable || sso ? 'start' : 'password'

  const [step, setStep] = useState<SignInStep>(firstStep)
  const trail = useRef<TrailEntry[]>([])
  const changeToken = useRef<string | null>(null)
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const [alert, setAlert] = useState<SignInAlert | null>(null)
  // The wait ends on its own: the buttons come back and the countdown's sentence goes.
  const guard = useAttemptGuard({ now, onWaitEnd: () => setAlert((a) => (a?.kind === 'rate_limited' ? null : a)) })
  const { pending, blockedUntil } = guard

  // A success holds the guard while the page leaves. Restored from the back-forward cache, the page
  // comes back with it still held and nothing left to free it.
  const release = guard.end
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) release()
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [release])

  // Leaving the change step by any way (Back, "Sign in again", a restart) ends it: a new sign-in
  // brings a new token.
  useEffect(() => {
    if (step !== 'change-password') changeToken.current = null
  }, [step])

  const clearAlert = () => setAlert(keepRateLimit)

  // One attempt at a time, none while a wait runs. The previous alert goes as the attempt starts, so
  // the same failure twice is a new alert and is announced again. A success keeps the guard held:
  // the page is leaving, and a second press in that window would make a second session.
  const startAttempt = (): boolean => {
    if (!guard.start()) return false
    setAlert(null)
    return true
  }
  const endAttempt = guard.end

  const report = (err: unknown, flow: AuthFlow, extra?: Pick<SignInAlert, 'codeRefused'>): AuthErrorKind => {
    const kind = classifyAuthError(err, flow)
    if (kind === 'rate_limited') {
      const seconds = retryAfterSeconds(err) ?? 60
      guard.hold(seconds)
      setAlert({ kind, count: seconds, ...extra })
      return kind
    }
    if (kind === 'passkey_off') {
      // For the rest of this visit. The start step only has the passkey to offer without a link's SSO.
      setPasskeyOff(true)
      if (!sso) setStep((s) => (s === 'start' ? 'password' : s))
    }
    setAlert({ kind, reference: authReference(err, kind), ...extra })
    return kind
  }

  const finishSignIn = (user: User | null | undefined): boolean => {
    const res = finalizeLoginResult(user)
    if (!res.ok) {
      setAlert({ kind: 'tenant_missing' })
      return false
    }
    setLastTenant(tenant)
    onSignedIn(res.user, res.tenantId)
    return true
  }

  // An attempt's success: the guard stays held while the page navigates away, and is freed only when
  // the success is refused (`tenant_missing`) or the page's own code throws, so the button comes back.
  const finishHeld = (user: User | null | undefined): boolean => {
    let signedIn = false
    try {
      signedIn = finishSignIn(user)
    } finally {
      if (!signedIn) endAttempt()
    }
    return signedIn
  }

  const goTo = (next: SignInStep, openerTestId?: string) => {
    // The change step is no place to come back to (its token goes when it does): the history keeps
    // what led to it.
    if (step !== 'change-password') trail.current.push({ step, opener: openerTestId ?? null })
    setFocusTarget(null)
    setAlert(keepRateLimit)
    setStep(next)
  }

  const back = () => {
    const last = trail.current.pop()
    setFocusTarget(last?.opener ?? null)
    setAlert(keepRateLimit)
    setStep(last?.step ?? firstStep)
  }

  // `focus` names the control to land on when it isn't the opener: an explicit "use X" lands on X.
  const returnTo = (target: SignInStep, focus?: string | null) => {
    const at = trail.current.map((e) => e.step).lastIndexOf(target)
    if (at < 0) return goTo(target)
    const entry = trail.current[at]
    trail.current = trail.current.slice(0, at)
    setFocusTarget(focus === undefined ? entry.opener : focus)
    setAlert(keepRateLimit)
    setStep(target)
  }

  const restart = (next: SignInAlert) => {
    trail.current = []
    setFocusTarget(null)
    setAlert(next)
    setStep(firstStep)
  }

  const beginPasswordChange = (token: string) => {
    changeToken.current = token
    // Back from here is what led to it: the password step, or the start step for a passkey. The
    // second factor is spent by now, so its steps are no place to return to.
    trail.current = trail.current.filter((e) => !MFA_STEPS.includes(e.step))
    if (!MFA_STEPS.includes(step)) trail.current.push({ step, opener: null })
    setFocusTarget(null)
    setAlert(keepRateLimit)
    setStep('change-password')
  }

  const holdForPasswordChange = (answer: PasswordChangeOutcome): boolean => {
    endAttempt()
    // A flag without its token is a broken answer, as a challenge without its token is: never a
    // sign-in, and nothing to continue on.
    if (!answer.password_change_token) {
      setAlert({ kind: 'server' })
      return false
    }
    beginPasswordChange(answer.password_change_token)
    return true
  }

  const challenge = useMfaChallenge({
    step, now, tenant, email, passkeysUsable, startAttempt, endAttempt, report, setAlert, finishHeld, goTo, returnTo, restart,
    holdForPasswordChange,
  })

  // Only the server call is in the `try`: what follows a success is the page's own code, and a fault
  // there must not read as a failed sign-in.
  const signInWithPassword = async (password: string, clearRefused?: () => void): Promise<'ok' | 'mfa' | 'change' | 'error'> => {
    if (!startAttempt()) return 'error'
    let data: Awaited<ReturnType<typeof login>>
    try {
      // The server trims both (validateEmail, FindOrganizationBySlug); trimming here as well keeps
      // what is stored as the last tenant the slug that signed in.
      data = await login(email.trim(), password, tenant.trim())
    } catch (err) {
      // Each refusal counts toward the account's lock: the refused value goes before the guard does.
      if (classifyAuthError(err, 'login') === 'invalid') clearRefused?.()
      endAttempt()
      report(err, 'login')
      return 'error'
    }
    if (data.mfa_required) {
      endAttempt()
      // Never a session from a challenge: no token means a broken answer, not a sign-in.
      if (!data.mfa_session_token) {
        setAlert({ kind: 'server' })
        return 'error'
      }
      // `mfa_methods` is `omitempty`: absent is the server's empty list.
      challenge.begin(data.mfa_session_token, data.mfa_methods ?? [])
      return 'mfa'
    }
    // Before the success chokepoint, so no answer with the flag can sign anyone in.
    if (data.password_change_required) return holdForPasswordChange(data) ? 'change' : 'error'
    return finishHeld(data.user) ? 'ok' : 'error'
  }

  const signInWithPasskey = async (): Promise<void> => {
    if (!startAttempt()) return
    let data: Awaited<ReturnType<typeof loginWithPasskey>>
    try {
      data = await loginWithPasskey({ tenant_slug: tenant.trim(), email: email.trim() })
    } catch (err) {
      endAttempt()
      report(err, 'passkey')
      return
    }
    if (data.password_change_required) {
      holdForPasswordChange(data)
      return
    }
    finishHeld(data.user as User | undefined)
  }

  // The change step's submit. Only the server call is in the `try`, as for the other sign-ins. A
  // refused password keeps the token (the server burns it after five); a 401 means it is gone already,
  // and a success spends it, so in every case nothing is sent on it twice. A submit with no token
  // left (its alert cleared by an edit since) says what the 401 says, so the step offers "Sign in
  // again" instead of a button that does nothing.
  const changePassword = async (newPassword: string, onRefused?: () => void): Promise<'ok' | 'error'> => {
    const token = changeToken.current
    if (token === null) {
      setAlert({ kind: 'change_expired', reference: null })
      return 'error'
    }
    if (!startAttempt()) return 'error'
    let data: Awaited<ReturnType<typeof changeRequiredPassword>>
    try {
      data = await changeRequiredPassword(token, newPassword)
    } catch (err) {
      endAttempt()
      const kind = report(err, 'change')
      if (kind === 'change_expired') changeToken.current = null
      // After the alert is set, so the step draws both before it moves the focus.
      else if (kind === 'password_policy') onRefused?.()
      return 'error'
    }
    changeToken.current = null
    return finishHeld(data.user) ? 'ok' : 'error'
  }

  // Same-origin, from the link's protocol and a slug that passes the one pattern at the click
  // (PF-16): the field is editable, so what the link said is not enough.
  const continueWithSso = () => {
    const slug = tenant.trim()
    if (!sso || !TENANT_SLUG_RE.test(slug)) return
    window.location.assign(`/api/v1/auth/${sso}/${encodeURIComponent(slug)}/login`)
  }

  return {
    step,
    firstStep,
    tenant,
    tenantSource,
    setTenant: (slug) => {
      setTenantValue(slug)
      setTenantSource('none')
      clearAlert()
    },
    email,
    setEmail: (value) => {
      setEmailValue(value)
      clearAlert()
    },
    passkeysUsable,
    sso,
    alert,
    clearAlert,
    pending,
    blockedUntil,
    goTo,
    back,
    returnTo,
    focusTarget,
    signInWithPassword,
    signInWithPasskey,
    beginPasswordChange,
    changePassword,
    continueWithSso,
    methods: challenge.methods,
    chosen: challenge.chosen,
    pickMethod: challenge.pickMethod,
    resendCode: challenge.resendCode,
    verifyCode: challenge.verifyCode,
    verifyRecovery: challenge.verifyRecovery,
  }
}
