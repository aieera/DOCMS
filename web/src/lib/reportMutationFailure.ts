// How a page reports a failed change. The caller passes `suppressErrorToast` to the API call, so the
// client's generic toast stays quiet and this is the one message the user gets (PF-18): what failed,
// and the service's own reason under it when it gave one.
import { readErrorMessage } from '@/api/client'
import { notify } from '@/lib/notify'

export function reportMutationFailure(message: string, error: unknown): void {
  const reason = readErrorMessage(error)
  if (reason) notify.error(message, { description: reason })
  else notify.error(message)
}
