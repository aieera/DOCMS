// What a typed or pasted code becomes before it goes to the server, which compares ASCII.

// An Arabic keyboard types Arabic-Indic (U+0660..9) or Extended Arabic-Indic (U+06F0..9) digits
// (PF-24). The low nibble of each code point is the digit's value in both blocks.
function toAsciiDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) & 0xf))
}

// Text pasted from an RTL message can carry invisible format characters (LRM, RLM, FSI, PDI,
// and so on: category Cf). The server would refuse the code and count an attempt. No code contains one.

/** TOTP and one-time codes: mapped digits, no whitespace, no format characters. */
export function normalizeOtp(s: string): string {
  return toAsciiDigits(s).replace(/[\s\p{Cf}]/gu, '')
}

/** The filter of a digits-only code box: a bare `\D` would delete Arabic digits instead of keeping them. */
export function digitsOnly(s: string): string {
  return toAsciiDigits(s).replace(/\D/g, '')
}

/**
 * Recovery codes are 8 characters of A-Z and 2-9 with no separator (mfa.go:667-690), so every hyphen
 * can go, whichever one a person or a document typed (category Pd holds them all, ASCII included).
 */
export function normalizeRecoveryCode(s: string): string {
  return toAsciiDigits(s).replace(/[\s\p{Cf}\p{Pd}]/gu, '').toUpperCase()
}

/** A whole authenticator code: what a six-digit box lets through to the server. */
export function isSixDigits(code: string): boolean {
  return /^\d{6}$/.test(code)
}

/** A TOTP secret as a person reads it: groups of four. For display only; copy the raw secret. */
export function formatSecret(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(' ') ?? ''
}
