import { getCurrentUser } from '@/api/auth'
import { outcomeUnknown } from '@/lib/totpErrors'

/**
 * Where two-step stands after a call whose reply never came (`outcomeUnknown`: none at all, or a
 * gateway's 502, 503 or 504). The server commits, then answers, so the call may have gone through:
 * `/auth/me` says what is true now. `undefined` when the reply was a real one (nothing is in doubt)
 * or when that read fails too, and then the caller says it couldn't tell.
 */
export async function twoStepAfterLostReply(err: unknown): Promise<boolean | undefined> {
  if (!outcomeUnknown(err)) return undefined
  try {
    return (await getCurrentUser({ suppressErrorToast: true })).mfa_enabled === true
  } catch {
    return undefined
  }
}
