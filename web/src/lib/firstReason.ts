import { readErrorMessage } from '@/api/client'

/**
 * The server's reason for the first call of a batch that gave one. `runBatched` keeps only an
 * error's transport message, so each worker reports its error here (`note`) and the summary toast
 * quotes the reason (a held document, a read-only licence, a refusal); `value` is null when the
 * server said nothing.
 */
export function firstReason() {
  let reason: string | null = null
  return {
    note(e: unknown) {
      reason ??= readErrorMessage(e)
    },
    get value() {
      return reason
    },
  }
}
