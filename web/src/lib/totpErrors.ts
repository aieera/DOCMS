// What a refused two-step call means, as a `common` catalogue key. The session routes of
// services/auth (service/mfa.go) refuse a code with a 400 or a 409, not a 401: a wrong code is a 400 on
// `totp_code`, or on `code` when turning off; a 409 means two-step is not on. Fixtures: src/test/authFixtures.ts.
//
// Only the new-codes route can tell a replay from a wrong code (`TOTP_CODE_USED`, usually the code that
// just signed the user in). Confirm and turn-off answer both the same way (`acceptTOTP`), so on those
// two the sentence has to cover both: a right code must not read as simply wrong.
//
// Never log what comes in here: an axios error's `config.data` holds the code (PF-44).

interface WireResponse {
  status?: number
  data?: { type?: unknown; field?: unknown } | string
}

/** Which call was refused. `disable_recovery` is turning off with a recovery code. */
export type TotpFlow = 'confirm' | 'disable' | 'disable_recovery' | 'regenerate'

const REFUSED: Record<TotpFlow, string> = {
  confirm: 'settings.totp.code_refused',
  disable: 'settings.totp.code_refused',
  disable_recovery: 'settings.totp.recovery_invalid',
  regenerate: 'settings.recovery.code_invalid',
}

// The server commits, then answers: when no answer came, the call may have gone through, and the
// sentence must not say it didn't (C I-1).
const UNKNOWN: Record<TotpFlow, string> = {
  confirm: 'settings.totp.unknown_confirm',
  disable: 'settings.totp.unknown_disable',
  disable_recovery: 'settings.totp.unknown_disable_recovery',
  regenerate: 'settings.totp.unknown_regenerate',
}

/**
 * No reply at all, or a gateway's 502, 503 or 504: what the server did is unknown. A status of its own
 * (a 500 included) is an answer: the transaction rolled back.
 */
export function outcomeUnknown(err: unknown): boolean {
  const status = (err as { response?: WireResponse } | null | undefined)?.response?.status
  return status === undefined || status === 502 || status === 503 || status === 504
}

export function totpErrorKey(err: unknown, flow: TotpFlow): string {
  if (outcomeUnknown(err)) return UNKNOWN[flow]
  const res = (err as { response?: WireResponse } | null | undefined)?.response
  const body = typeof res?.data === 'object' && res.data !== null ? res.data : {}
  if (res?.status === 400 && body.type === 'TOTP_CODE_USED') return 'settings.recovery.code_used'
  if (res?.status === 400 && (body.field === 'totp_code' || body.field === 'code')) return REFUSED[flow]
  if (res?.status === 409) return 'settings.recovery.mfa_off'
  if (res?.status === 429) return 'settings.totp.too_many_tries'
  return 'settings.totp.failed'
}
