// The sign-in machine's shapes, shared by useSignIn, useMfaChallenge and the step views (./steps).
import type { PasswordChangeOutcome } from '@/api/auth'
import type { MFAMethod } from '@/api/mfa'
import type { AuthErrorKind, AuthFlow } from '@/lib/authErrors'
import type { TenantSource } from '@/lib/lastTenant'
import type { User } from '@/types/api'

/** What /login reads from its address (routes/login.tsx validates it): kept here, so the hook and the steps never import the route. */
export type LoginSearch = { redirect?: string; tenant?: string; sso?: 'saml' | 'oidc' }

export type SignInStep =
  | 'start'
  | 'password'
  | 'sso'
  | 'sent'
  | 'mfa-picker'
  | 'mfa-verify'
  | 'mfa-recovery'
  | 'change-password'

/**
 * Second-factor kinds beside `classifyAuthError`'s: `totp_refused` is a refused authenticator code,
 * which may be a correct one used twice (the server answers both alike); `push_pending` a push not
 * approved (PF-14); `email_resent`, `sms_resent` a new code sent. The last three are notes, not
 * failures.
 */
export type MfaAlertKind = 'mfa_expired' | 'totp_refused' | 'push_pending' | 'email_resent' | 'sms_resent'

export interface SignInAlert {
  kind: AuthErrorKind | 'tenant_missing' | MfaAlertKind
  /** The seconds of a `rate_limited` wait. */
  count?: number
  /** The correlation id of a `server` fault (`authReference`), null for every other kind. */
  reference?: string | null
  /** The code in the field was refused, though the alert says something else: clear it, don't resend it. */
  codeRefused?: boolean
}

/** A second-factor method as `POST /auth/login` lists it (service/mfa_methods.go `EnrolledMethod`). */
export interface MethodOption {
  method: MFAMethod
  strength: number
  /** Masked by the server ("a***@example.com", "***2671"); email and SMS only. */
  destination?: string
}

export interface SignInController {
  step: SignInStep
  firstStep: 'start' | 'password'
  tenant: string
  /** Where `tenant` came from. A tenant the person typed is `none`: only a resolved one shows as a chip. */
  tenantSource: TenantSource
  setTenant(slug: string): void
  email: string
  setEmail(email: string): void
  passkeysUsable: boolean
  sso: 'saml' | 'oidc' | null
  alert: SignInAlert | null
  clearAlert(): void
  pending: boolean
  /** While set, the steps' submit buttons are off: a `rate_limited` wait (epoch ms). */
  blockedUntil: number | null
  goTo(step: SignInStep, openerTestId?: string): void
  back(): void
  /**
   * Go to the step a control names ("Use a passkey instead": start), cutting the history back to
   * it, with focus on the control there that led on. A step the history never passed opens fresh.
   */
  /** Back to `step` in the trail; focus lands on its opener, or on `focus` (a `data-focus` name, or null for the step's own). */
  returnTo(step: SignInStep, focus?: string | null): void
  /** The `data-focus` name of the control to focus when the step mounts: the opener, after `back()`. */
  focusTarget: string | null
  /**
   * `clearRefused` empties the field when the server refuses the password, before the one-attempt guard
   * is released: a submit in the frame before the step redraws then has nothing to send again (A M-1).
   */
  signInWithPassword(password: string, clearRefused?: () => void): Promise<'ok' | 'mfa' | 'change' | 'error'>
  signInWithPasskey(): Promise<void>
  /**
   * A sign-in answered "choose a new password first" (an administrator set this one): no session was
   * issued, and `token` is what `changePassword` spends. It is held here, in memory, for the change
   * step alone: never in an address or in storage, and gone when the step is left.
   */
  beginPasswordChange(token: string): void
  /**
   * The change step's submit: sends the held token with the person's own password, and on success
   * signs in as any sign-in does. `onRefused` runs when the server refused the password itself (the
   * tenant's rules, or the temporary one again), once its alert is drawn, so the step can mark the
   * field. A token the server no longer knows is dropped, and nothing more is sent on it.
   */
  changePassword(newPassword: string, onRefused?: () => void): Promise<'ok' | 'error'>
  continueWithSso(): void
  /** The second factor's methods in the server's order, strongest first, less those that can't run here. */
  methods: MethodOption[]
  /** The method of the code step: the one picked, or the authenticator app for the server's empty list. */
  chosen: MethodOption | null
  pickMethod(m: MethodOption): Promise<void>
  /** Email and SMS: send the chosen method's code again. The email start replaces the earlier code. */
  resendCode(): Promise<void>
  verifyCode(code: string): Promise<void>
  verifyRecovery(code: string): Promise<void>
}

export interface UseSignInParams {
  search: LoginSearch
  onSignedIn: (user: User, tenantId: string) => void
  now?: () => number
}

/** What the sign-in machine lends the second factor (useMfaChallenge). */
export interface ChallengeHost {
  step: SignInStep
  now(): number
  tenant: string
  email: string
  passkeysUsable: boolean
  /** Claims the page's one attempt; false while one runs or a rate-limit wait does. */
  startAttempt(): boolean
  endAttempt(): void
  /** Shows a failure as its `classifyAuthError` kind (a 429 starts the wait) and returns the kind. */
  report(err: unknown, flow: AuthFlow, extra?: Pick<SignInAlert, 'codeRefused'>): AuthErrorKind
  setAlert(alert: SignInAlert): void
  /** The success chokepoint; false when it refused the user (`tenant_missing`). */
  finishHeld(user: User | null | undefined): boolean
  goTo(step: SignInStep, openerTestId?: string): void
  /** Back to `step` in the trail; focus lands on its opener, or on `focus` (a `data-focus` name, or null for the step's own). */
  returnTo(step: SignInStep, focus?: string | null): void
  /** Back to the first step with `alert`, the history cleared. */
  restart(alert: SignInAlert): void
  /**
   * Every sign-in answer that carries `password_change_required` goes through here instead of the
   * success chokepoint: the change step opens on its token, or, for a broken answer without one, the
   * `server` alert shows and the step stays (false). Ends the attempt either way; no session was issued.
   */
  holdForPasswordChange(answer: PasswordChangeOutcome): boolean
}

export interface MfaChallenge {
  methods: MethodOption[]
  chosen: MethodOption | null
  pickMethod(m: MethodOption): Promise<void>
  resendCode(): Promise<void>
  verifyCode(code: string): Promise<void>
  verifyRecovery(code: string): Promise<void>
  /** `mfa_required` after a password: a new challenge at no attempts, on the picker or the code. */
  begin(token: string, methods: readonly MethodOption[]): void
}
