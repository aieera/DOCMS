// The second factor of a password sign-in (spec SP6 4.3): the picker, a code, a recovery code. The
// sign-in machine (useSignIn) lends it its steps, its one-attempt guard and its success chokepoint;
// this hook holds the challenge and talks to the MFA routes.
//
// The server's rules, read in services/auth (internal/service/mfa.go, mfa_methods.go), which the page
// mirrors so it never sends what can only fail:
// - the MFA session lives 5 minutes from the password (`MFASessionTTL`), and its third failed code,
//   TOTP, email, SMS or recovery alike, tears it down (`handleMFAFailure`, `MFAAttemptsMax`). Push
//   failures are not counted (mfa_methods.go:566-590), and no browser can approve one (PF-14);
// - every refusal is one JSON 401 (`ErrUnauthorized`): a wrong code, a correct TOTP code used twice,
//   a session that ended, or Redis or Postgres failing behind it (`VerifyMFA`, mfa.go:340-400). The
//   free check, `POST /auth/mfa/methods` (no limiter, nothing counted), answers 401 when Redis has no
//   session or can't be reached (`resolveMFATenant` reads any error as none, mfa.go:313-323) and 5xx
//   when the policy or methods lookup fails (mfa_methods.go:116-212). A refused code is checked with
//   it first: a session gone (or Redis down) reads as expired, a database fault as the server's. A
//   fault over before the check still reads as a refused code. The session is deleted before the
//   sign-in is written (mfa.go:397, :450), so a verify's 5xx is checked the same way;
// - a start call's only 401 is a session Redis can't find (`resolveMFASession`); a 409 is a method
//   this tenant or user can't use (`ErrMethodUnavailable`, or TOTP with no secret at mfa.go:652-655).
//
// The token lives in a ref while its steps show, and goes when they do. Nothing here is logged,
// stored or put in a URL: an axios error's `config.data` holds the code (PF-44).
import { useEffect, useRef, useState } from 'react'

import { verifyMFA, verifyRecoveryCode, type PasswordChangeOutcome } from '@/api/auth'
import {
  listEnrolledMethodsByMFASession, startEmailOTP, startPushChallenge, startSMSOTP,
  verifyEmailOTP, verifyPushChallenge, verifySMSOTP, type MFAMethod,
} from '@/api/mfa'
import { loginWithPasskey } from '@/api/webauthn'
import { authReference, classifyAuthError } from '@/lib/authErrors'
import { normalizeOtp, normalizeRecoveryCode } from '@/lib/authCodes'
import type { User } from '@/types/api'
import type { ChallengeHost, MethodOption, MfaChallenge, SignInAlert, SignInStep } from './signInTypes'

export type { ChallengeHost, MfaChallenge } from './signInTypes'

/** `MFASessionTTL`, services/auth/internal/service/service.go:55. */
export const MFA_SESSION_TTL_MS = 300_000
/** `MFAAttemptsMax`, service.go:56. */
export const MFA_ATTEMPTS_MAX = 3

const KNOWN: readonly MFAMethod[] = ['passkey', 'totp', 'push', 'email', 'sms']
// The server's empty list is its legacy "authenticator app only" (endpoints.go:130-133).
const TOTP_ONLY: MethodOption = { method: 'totp', strength: 4 }
export const MFA_STEPS: readonly SignInStep[] = ['mfa-picker', 'mfa-verify', 'mfa-recovery']

// `user` is absent when the answer is a request for a new password instead of a session.
type Verified = { user: User } & PasswordChangeOutcome
type Liveness = 'alive' | 'dead' | { err: unknown }
type Which = MFAMethod | 'recovery'

// What a refused code says. A TOTP refusal may be a correct code used twice (`acceptTOTP` burns its
// time step), so it says to wait for the next one, as My settings does; an emailed, texted or
// recovery code can't be waited out.
const REFUSED: Partial<Record<Which, SignInAlert['kind']>> = { totp: 'totp_refused', push: 'push_pending' }
const statusOf = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status ?? 0

export function useMfaChallenge(host: ChallengeHost): MfaChallenge {
  const token = useRef<string | null>(null)
  const startedAt = useRef(0)
  const attempts = useRef(0)
  const pushId = useRef<string | null>(null)
  // The last code the server refused on this challenge, as `which:value`. It is never sent again: the
  // step clears it a render after the answer, and a submit in that frame would spend a try (A M-1).
  const lastRefused = useRef<string | null>(null)
  // The server's list, less what can't run here: what answered 409, and a passkey this browser can't use.
  const [offered, setOffered] = useState<MethodOption[]>([])
  const [chosen, setChosen] = useState<MethodOption | null>(null)

  const drop = () => {
    token.current = null
    attempts.current = 0
    pushId.current = null
    lastRefused.current = null
    setOffered([])
    setChosen(null)
  }

  // Leaving the MFA steps by any way (Back, a link, the expiry) ends the challenge (PF-13): a new
  // password sign-in starts a new one.
  useEffect(() => {
    if (token.current !== null && !MFA_STEPS.includes(host.step)) drop()
  }, [host.step])

  const end = (alert: SignInAlert) => {
    drop()
    host.restart(alert)
  }
  const expire = () => end({ kind: 'mfa_expired', reference: null })
  const expired = () => host.now() - startedAt.current >= MFA_SESSION_TTL_MS

  // A method that can't run here leaves the list. Nothing left (the server's empty list included)
  // means nothing to choose: the first step, where a passkey or another password try is.
  const gone = (method: MFAMethod) => {
    const left = offered.filter((m) => m.method !== method)
    setOffered(left)
    if (left.length === 0) return end({ kind: 'method_unavailable', reference: null })
    if (host.step !== 'mfa-picker') host.returnTo('mfa-picker')
    host.setAlert({ kind: 'method_unavailable', reference: null })
  }

  // Signed in. A refusal at the chokepoint (`tenant_missing`) leaves a spent session behind.
  const signedIn = (user: User | null | undefined) => {
    if (!host.finishHeld(user)) end({ kind: 'tenant_missing' })
  }

  // The last factor passed, but an administrator set the password: nothing was issued, and the
  // change step takes over from here (it drops this challenge when the step changes). A challenge
  // left meanwhile (Back, the expiry) has nothing to continue: the next sign-in starts again.
  const changeInstead = (answer: PasswordChangeOutcome, tok: string | null) => {
    if (token.current !== tok) return host.endAttempt()
    host.holdForPasswordChange(answer)
  }

  const liveness = async (tok: string): Promise<Liveness> => {
    try {
      await listEnrolledMethodsByMFASession(tok)
      return 'alive'
    } catch (err) {
      return classifyAuthError(err, 'mfa') === 'code_invalid' ? 'dead' : { err }
    }
  }

  // A refused code (a JSON 401). Counted as the server counts, on the safe side: a 401 it didn't
  // count (a lookup that failed) still costs one here, so the page never offers a try the server
  // won't take.
  const refusedCode = async (which: Which, tok: string, value: string) => {
    const counted = which !== 'push'
    if (counted) lastRefused.current = `${which}:${value}`
    if (counted) attempts.current += 1
    if (attempts.current >= MFA_ATTEMPTS_MAX) {
      host.endAttempt()
      return expire()
    }
    const live = await liveness(tok)
    host.endAttempt()
    if (token.current !== tok) return
    if (live === 'dead') return expire()
    // The check failed: say why, and still clear the refused code, so Verify doesn't send it again.
    if (live !== 'alive') {
      host.report(live.err, 'mfa', { codeRefused: counted })
      return
    }
    host.setAlert({ kind: REFUSED[which] ?? 'code_invalid', reference: null })
  }

  const refused = async (err: unknown, which: Which, tok: string, value: string) => {
    const kind = classifyAuthError(err, 'mfa')
    if (kind === 'code_invalid') return refusedCode(which, tok, value)
    // A 5xx after the server spent the session leaves nothing to retry on (push never gets there).
    if (statusOf(err) >= 500 && which !== 'push') {
      const live = await liveness(tok)
      host.endAttempt()
      if (token.current !== tok) return
      if (live === 'dead') return end({ kind: 'server', reference: authReference(err, 'server') })
      host.report(err, 'mfa')
      return
    }
    host.endAttempt()
    if (kind === 'method_unavailable' && which !== 'recovery') return gone(which)
    // The session was spent before the account was checked (mfa.go:397, :450; session.go:42).
    if (kind === 'account_not_active') return end({ kind, reference: null })
    host.report(err, 'mfa')
  }

  // Every request on the challenge: never on a lapsed one, one at a time, and a late answer for a
  // challenge already dropped changes nothing.
  const attempt = async (which: Which, value: string, call: (tok: string) => Promise<Verified>) => {
    const tok = token.current
    if (tok === null) return
    if (expired()) return expire()
    // The code just refused: said again, not sent again.
    if (which !== 'push' && lastRefused.current === `${which}:${value}`) {
      return host.setAlert({ kind: REFUSED[which] ?? 'code_invalid', reference: null })
    }
    if (!host.startAttempt()) return
    let data: Verified
    try {
      data = await call(tok)
    } catch (err) {
      if (token.current !== tok) return host.endAttempt()
      return refused(err, which, tok, value)
    }
    if (data.password_change_required) return changeInstead(data, tok)
    signedIn(data.user)
  }

  // DEF-08: the picker's passkey is a full passkey sign-in of its own, on the tenant and email that
  // just passed the password. It needs no MFA session, and leaves the unused one to lapse.
  const pickPasskey = async () => {
    const tok = token.current
    if (!host.passkeysUsable) return gone('passkey')
    if (!host.startAttempt()) return
    let data: Awaited<ReturnType<typeof loginWithPasskey>>
    try {
      data = await loginWithPasskey({ tenant_slug: host.tenant.trim(), email: host.email.trim() })
    } catch (err) {
      host.endAttempt()
      // The picker was left meanwhile: its passkey's failure belongs to no step on screen.
      if (token.current !== tok) return
      // A 501: passkeys are off on this deployment. On the picker that is one method less.
      if (host.report(err, 'passkey') === 'passkey_off') gone('passkey')
      return
    }
    if (data.password_change_required) return changeInstead(data, tok)
    signedIn(data.user as User | undefined)
  }

  // A method's start: the code goes out (email, SMS), the push is sent, TOTP needs nothing. True
  // when it went and the challenge is still the one it went for.
  const start = async (m: MethodOption): Promise<boolean> => {
    const tok = token.current
    if (tok === null) return false
    if (expired()) {
      expire()
      return false
    }
    if (!host.startAttempt()) return false
    try {
      if (m.method === 'push') pushId.current = (await startPushChallenge(tok)).challenge_id
      else if (m.method === 'email') await startEmailOTP(tok)
      else if (m.method === 'sms') await startSMSOTP(tok)
    } catch (err) {
      host.endAttempt()
      if (token.current !== tok) return false
      const kind = classifyAuthError(err, 'mfa')
      if (kind === 'code_invalid') expire()
      else if (kind === 'method_unavailable') gone(m.method)
      else host.report(err, 'mfa')
      return false
    }
    host.endAttempt()
    return token.current === tok
  }

  const pickMethod = async (m: MethodOption) => {
    if (token.current === null) return
    if (m.method === 'passkey') return pickPasskey()
    if (!(await start(m))) return
    setChosen(m)
    host.goTo('mfa-verify', `mfa-pick-${m.method}`)
  }

  // Server C2: a code that never came. The email start overwrites the stored code
  // (mfa_methods.go:261); Twilio Verify decides for SMS, so its note only says to use the newest.
  const resendCode = async () => {
    const m = chosen
    if (!m || (m.method !== 'email' && m.method !== 'sms')) return
    if (await start(m)) host.setAlert({ kind: m.method === 'email' ? 'email_resent' : 'sms_resent', reference: null })
  }

  const verifyCode = async (code: string) => {
    const method = chosen?.method
    const otp = normalizeOtp(code)
    if (!method || method === 'passkey' || (method !== 'push' && otp === '')) return
    await attempt(method, otp, (tok) => {
      if (method === 'totp') return verifyMFA(tok, otp)
      if (method === 'email') return verifyEmailOTP(tok, otp)
      if (method === 'sms') return verifySMSOTP(tok, otp)
      // PF-14: the server wants a device-signed ack (ADR 0122), which no browser has.
      return verifyPushChallenge(tok, pushId.current ?? '', code || 'ack')
    })
  }

  // DEF-05.
  const verifyRecovery = async (code: string) => {
    const recovery = normalizeRecoveryCode(code)
    if (recovery === '') return
    await attempt('recovery', recovery, (tok) => verifyRecoveryCode(tok, recovery))
  }

  const begin = (tok: string, list: readonly MethodOption[]) => {
    token.current = tok
    startedAt.current = host.now()
    attempts.current = 0
    pushId.current = null
    lastRefused.current = null
    // Server order, strongest first (ADR 0063): never re-sorted here.
    const known = list.filter((m) => KNOWN.includes(m.method))
    const runnable = host.passkeysUsable ? known : known.filter((m) => m.method !== 'passkey')
    setOffered(runnable.length > 0 ? runnable : known)
    setChosen(list.length === 0 ? TOTP_ONLY : null)
    host.goTo(list.length === 0 ? 'mfa-verify' : 'mfa-picker')
  }

  return { methods: offered, chosen, pickMethod, resendCode, verifyCode, verifyRecovery, begin }
}
