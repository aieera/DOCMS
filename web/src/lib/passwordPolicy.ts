// The client's copy of what the server accepts, which is validatePasswordAgainst
// (services/auth/internal/service/password_policy.go) and then bcrypt. The server stays the authority;
// this only says why before it is asked. The tenant's policy (`GET /auth/password-policy`) sets the
// minimum length and which classes are required; the rest is fixed, as it is on the server: `len(pw)`
// is bytes, `unicode.IsUpper`/`IsLower`/`IsDigit` are the Lu/Ll/Nd categories, and the specials are
// the set below.
export const PASSWORD_SPECIALS = '!@#$%^&*'

/** The rules a tenant sets, as `GET /auth/password-policy` serves them. Lengths are bytes. */
export interface PasswordPolicy {
  min_length: number
  require_upper: boolean
  require_lower: boolean
  require_digit: boolean
  require_special: boolean
}

/** What the server serves a tenant that never saved a policy, and what the pages hold to until theirs arrives. */
export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = {
  min_length: 12,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: true,
}

// Not the tenant's to set: bcrypt.GenerateFromPassword refuses more than 72 bytes, which is why the
// server answers a field error for 73 or more (validatePasswordAgainst, MaxPasswordBytes).
export const MAX_PASSWORD_BYTES = 72

export type PolicyRule = 'length' | 'upper' | 'lower' | 'digit' | 'special' | 'match'

/** The rules a policy asks for, in the order they are shown: the length, each class it requires, the match. */
export function activeRules(p: PasswordPolicy): PolicyRule[] {
  return [
    'length',
    ...(p.require_upper ? (['upper'] as const) : []),
    ...(p.require_lower ? (['lower'] as const) : []),
    ...(p.require_digit ? (['digit'] as const) : []),
    ...(p.require_special ? (['special'] as const) : []),
    'match',
  ]
}

/**
 * Which rules a pair meets. A class the policy does not ask for reads as met: nothing is required of
 * it, so it never fails the pair. `activeRules` is what the pages draw.
 */
export function evaluatePasswordPolicy(
  password: string,
  confirm: string,
  policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY,
): Record<PolicyRule, boolean> {
  const bytes = new TextEncoder().encode(password).length
  return {
    length: bytes >= policy.min_length && bytes <= MAX_PASSWORD_BYTES,
    upper: !policy.require_upper || /\p{Lu}/u.test(password),
    lower: !policy.require_lower || /\p{Ll}/u.test(password),
    digit: !policy.require_digit || /\p{Nd}/u.test(password),
    special: !policy.require_special || /[!@#$%^&*]/.test(password),
    match: password !== '' && password === confirm,
  }
}

export function passwordMeetsPolicy(password: string, confirm: string, policy?: PasswordPolicy): boolean {
  return failingField(password, confirm, policy) === null
}

/** Where a pair fails: the password for any rule of its own, else Confirm when only `match` is unmet. */
export function failingField(
  password: string,
  confirm: string,
  policy?: PasswordPolicy,
): 'password' | 'confirm' | null {
  const { match, ...own } = evaluatePasswordPolicy(password, confirm, policy)
  if (!Object.values(own).every(Boolean)) return 'password'
  return match ? null : 'confirm'
}
