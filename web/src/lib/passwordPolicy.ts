// The client's copy of what the server accepts, which is validatePassword
// (services/auth/internal/service/service.go:181-201) and then bcrypt. The server stays the authority;
// this only says why before it is asked. Apart from the ceiling below, the rules match validatePassword
// line by line: `len(pw)` is bytes, `unicode.IsUpper`/`IsLower`/`IsDigit` are the Lu/Ll/Nd categories,
// and specialRE is the set below.
export const PASSWORD_SPECIALS = '!@#$%^&*'

const MIN_BYTES = 12
// Deliberately lower than validatePassword's 128: bcrypt.GenerateFromPassword refuses more than 72
// bytes (bcryptHash, service.go:231), so the server answers 73..128 with a 500 on every retry.
const MAX_BYTES = 72

export type PolicyRule = 'length' | 'upper' | 'lower' | 'digit' | 'special' | 'match'

export function evaluatePasswordPolicy(password: string, confirm: string): Record<PolicyRule, boolean> {
  const bytes = new TextEncoder().encode(password).length
  return {
    length: bytes >= MIN_BYTES && bytes <= MAX_BYTES,
    upper: /\p{Lu}/u.test(password),
    lower: /\p{Ll}/u.test(password),
    digit: /\p{Nd}/u.test(password),
    special: /[!@#$%^&*]/.test(password),
    match: password !== '' && password === confirm,
  }
}

export function passwordMeetsPolicy(password: string, confirm: string): boolean {
  return failingField(password, confirm) === null
}

/** Where a pair fails: the password for any rule of its own, else Confirm when only `match` is unmet. */
export function failingField(password: string, confirm: string): 'password' | 'confirm' | null {
  const { match, ...own } = evaluatePasswordPolicy(password, confirm)
  if (!Object.values(own).every(Boolean)) return 'password'
  return match ? null : 'confirm'
}
