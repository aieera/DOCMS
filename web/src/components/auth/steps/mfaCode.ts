// When a second-factor code is whole enough to send. Each refused code costs one of the session's
// three tries (`MFAAttemptsMax`), so a code that can only fail stays on the page with a word beside it.
import type { MFAMethod } from '@/api/mfa'
import { isSixDigits, normalizeOtp, normalizeRecoveryCode } from '@/lib/authCodes'

/** Recovery codes are 8 characters (service/mfa.go `generateRecoveryCodes`, unchanged since the first commit). */
export const RECOVERY_CODE_LENGTH = 8

/**
 * TOTP is six digits (`otp.DigitsSix`, mfa.go `totpMatchStep`) and so is the email code
 * (`generateNumericOTP(6)`). The SMS code is Twilio Verify's, whose length is the Verify service's
 * setting, so any digits go.
 */
export function codeComplete(method: MFAMethod, code: string): boolean {
  const otp = normalizeOtp(code)
  return method === 'sms' ? otp !== '' : isSixDigits(otp)
}

export function recoveryComplete(code: string): boolean {
  return normalizeRecoveryCode(code).length === RECOVERY_CODE_LENGTH
}
