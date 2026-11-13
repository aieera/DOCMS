import { useCallback, useState } from 'react'

import {
  authReference,
  classifyAuthError,
  retryAfterSeconds,
  type AuthErrorKind,
} from '@/lib/authErrors'
import { useAttemptGuard } from './useAttemptGuard'

export interface AuthFailure {
  kind: AuthErrorKind
  /** The seconds to wait, read only by `rate_limited`. */
  count: number
  reference: string | null
}

/** `ok`, the failure's kind, or `busy` when nothing was sent: one was already on its way, or a 429's wait runs. */
export type AuthRequestOutcome = 'ok' | 'busy' | AuthErrorKind

// Kept through an edit: a dead reset link stays dead whatever is typed, and its alert holds the way
// on; a 429's "Try again in N seconds" stays true until the wait ends.
const KEPT_ON_EDIT: ReadonlySet<AuthErrorKind> = new Set(['reset_expired', 'rate_limited'])

/**
 * One request of the invite, forgot and reset pages, on the sign-in step's guard (`useAttemptGuard`):
 * at most one in flight, none while a 429's `Retry-After` runs (`blocked`), and its failure kept for
 * one `AuthFailureAlert`. The failure clears when a request starts, so the same failure twice is
 * announced twice; when the wait ends, the button comes back and the wait's sentence goes. The
 * caught error is classified and dropped, never logged: an axios error's `config.data` holds the
 * password (PF-44).
 */
export function useAuthRequest(flow: 'invite' | 'reset' | 'change') {
  const [failure, setFailure] = useState<AuthFailure | null>(null)
  const { pending, blockedUntil, start, end, hold } = useAttemptGuard({
    onWaitEnd: () => setFailure((current) => (current?.kind === 'rate_limited' ? null : current)),
  })

  const send = useCallback(
    async (request: () => Promise<unknown>): Promise<AuthRequestOutcome> => {
      if (!start()) return 'busy'
      setFailure(null)
      try {
        await request()
        return 'ok'
      } catch (err) {
        const kind = classifyAuthError(err, flow)
        const count = retryAfterSeconds(err) ?? 60
        setFailure({ kind, count, reference: authReference(err, kind) })
        if (kind === 'rate_limited') hold(count)
        return kind
      } finally {
        end()
      }
    },
    [start, end, hold, flow],
  )

  // For an edit: the failure goes, unless what it says is still true (KEPT_ON_EDIT).
  const clearFailure = useCallback(() => {
    setFailure((current) => (current && KEPT_ON_EDIT.has(current.kind) ? current : null))
  }, [])

  /** A refusal of the page's own, before anything is sent: the same alert the server's would be. */
  const refuse = useCallback((kind: AuthErrorKind) => {
    setFailure((current) => (current && KEPT_ON_EDIT.has(current.kind) ? current : { kind, count: 0, reference: null }))
  }, [])

  return { pending, blocked: blockedUntil !== null, failure, send, clearFailure, refuse }
}
