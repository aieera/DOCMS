import { describe, it, expect } from 'vitest'

import {
  activeRules,
  DEFAULT_PASSWORD_POLICY,
  evaluatePasswordPolicy,
  failingField,
  MAX_PASSWORD_BYTES,
  passwordMeetsPolicy,
  PASSWORD_SPECIALS,
  type PasswordPolicy,
} from '../passwordPolicy'

const GOOD = 'Abcdefghij1!'

// Mirrors what the server accepts: validatePassword (service.go:181-201) rule by rule, and bcrypt's ceiling.
describe('evaluatePasswordPolicy', () => {
  it('passes a password that meets every rule', () => {
    expect(evaluatePasswordPolicy(GOOD, GOOD)).toEqual({
      length: true, upper: true, lower: true, digit: true, special: true, match: true,
    })
  })

  it.each([
    ['no uppercase', 'abcdefghij1!', 'upper'],
    ['no lowercase', 'ABCDEFGHIJ1!', 'lower'],
    ['no digit', 'Abcdefghijk!', 'digit'],
    ['a symbol outside the server set', 'Abcdefghij1?', 'special'],
  ] as const)('fails on %s', (_name, password, rule) => {
    expect(evaluatePasswordPolicy(password, password)[rule]).toBe(false)
  })

  it('counts UTF-8 bytes, as Go len(pw) does', () => {
    expect(evaluatePasswordPolicy('Aa1!ب', '').length).toBe(false) // 5 characters, 6 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'ب'.repeat(4), '').length).toBe(true) // 8 characters, 12 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(7), '').length).toBe(false) // 11 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(8), '').length).toBe(true) // 12 bytes
  })

  // bcrypt refuses more than 72 bytes, so 73..128 pass validatePassword and then answer a 500.
  it('stops at the 72 bytes bcrypt can hash, not at validatePassword\'s 128', () => {
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(68), '').length).toBe(true) // 72 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(69), '').length).toBe(false) // 73 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(124), '').length).toBe(false) // 128 bytes
  })

  it('applies the ceiling in bytes: a multi-byte password reaches it in far fewer characters', () => {
    expect(evaluatePasswordPolicy('Aa1!' + 'ب'.repeat(34), '').length).toBe(true) // 38 characters, 72 bytes
    expect(evaluatePasswordPolicy('Aa1!x' + 'ب'.repeat(34), '').length).toBe(false) // 39 characters, 73 bytes
  })

  it('reads letters and digits as Unicode categories, as Go unicode.IsUpper/IsLower/IsDigit do', () => {
    expect(evaluatePasswordPolicy('Éabcdefghi1!', '').upper).toBe(true)
    expect(evaluatePasswordPolicy('ÉABCDEFGHI1!', '').lower).toBe(false)
    expect(evaluatePasswordPolicy('éABCDEFGHI1!', '').lower).toBe(true)
    expect(evaluatePasswordPolicy('Abcdefghij٣!', '').digit).toBe(true)
    // Arabic letters have no case, so they satisfy neither rule on the server.
    expect(evaluatePasswordPolicy('بببببببب1!', '').upper).toBe(false)
    expect(evaluatePasswordPolicy('بببببببب1!', '').lower).toBe(false)
  })

  it.each([...PASSWORD_SPECIALS])('accepts %s as the special character', (c) => {
    expect(evaluatePasswordPolicy(`Abcdefghij1${c}`, '').special).toBe(true)
  })

  it('needs both fields equal and not empty', () => {
    expect(evaluatePasswordPolicy(GOOD, 'Abcdefghij1').match).toBe(false)
    expect(evaluatePasswordPolicy('', '').match).toBe(false)
  })
})

describe('passwordMeetsPolicy', () => {
  it('is true only when every rule holds', () => {
    expect(passwordMeetsPolicy(GOOD, GOOD)).toBe(true)
    expect(passwordMeetsPolicy(GOOD, 'other')).toBe(false)
    expect(passwordMeetsPolicy('Abcdefghij1?', 'Abcdefghij1?')).toBe(false)
  })
})

describe('failingField', () => {
  it('names the password for a rule of its own, Confirm when only the match fails, else nothing', () => {
    expect(failingField('Abcdefghij1?', 'Abcdefghij1?')).toBe('password')
    expect(failingField('Abcdefghij1?', 'other')).toBe('password')
    expect(failingField(GOOD, `${GOOD}x`)).toBe('confirm')
    expect(failingField('', '')).toBe('password')
    expect(failingField(GOOD, GOOD)).toBeNull()
  })
})

const RELAXED: PasswordPolicy = {
  min_length: 8,
  require_upper: true,
  require_lower: true,
  require_digit: true,
  require_special: false,
}

describe('DEFAULT_PASSWORD_POLICY', () => {
  it('is what the server serves a tenant that never saved one: 12 bytes and every class', () => {
    expect(DEFAULT_PASSWORD_POLICY).toEqual({
      min_length: 12,
      require_upper: true,
      require_lower: true,
      require_digit: true,
      require_special: true,
    })
  })

  it('has a fixed ceiling of 72 bytes, the most bcrypt can hash', () => {
    expect(MAX_PASSWORD_BYTES).toBe(72)
  })
})

describe('activeRules', () => {
  it('lists the length, each class the policy asks for and the match, in the order they are shown', () => {
    expect(activeRules(DEFAULT_PASSWORD_POLICY)).toEqual(['length', 'upper', 'lower', 'digit', 'special', 'match'])
  })

  it('leaves out each class the policy does not ask for', () => {
    expect(activeRules(RELAXED)).toEqual(['length', 'upper', 'lower', 'digit', 'match'])
    expect(activeRules({ ...RELAXED, require_upper: false, require_digit: false })).toEqual([
      'length', 'lower', 'match',
    ])
  })

  it('keeps the length and the match when no class is asked for', () => {
    const bare = { ...RELAXED, require_upper: false, require_lower: false, require_digit: false }
    expect(activeRules(bare)).toEqual(['length', 'match'])
  })
})

describe('evaluatePasswordPolicy with a tenant policy', () => {
  it('reads a password as valid under a shorter minimum and no special requirement', () => {
    expect(evaluatePasswordPolicy('Abcdefg1', 'Abcdefg1', RELAXED)).toEqual({
      length: true, upper: true, lower: true, digit: true, special: true, match: true,
    })
    expect(failingField('Abcdefg1', 'Abcdefg1', RELAXED)).toBeNull()
    expect(passwordMeetsPolicy('Abcdefg1', 'Abcdefg1', RELAXED)).toBe(true)
  })

  it('still fails that password under the default policy', () => {
    const met = evaluatePasswordPolicy('Abcdefg1', 'Abcdefg1')
    expect(met.length).toBe(false)
    expect(met.special).toBe(false)
    expect(failingField('Abcdefg1', 'Abcdefg1')).toBe('password')
  })

  it('takes the minimum from the policy, in bytes', () => {
    expect(evaluatePasswordPolicy('Abcdef1', '', RELAXED).length).toBe(false) // 7 bytes
    expect(evaluatePasswordPolicy('Abcdefg1', '', RELAXED).length).toBe(true) // 8 bytes
    const strict = { ...DEFAULT_PASSWORD_POLICY, min_length: 20 }
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(15), '', strict).length).toBe(false) // 19 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(16), '', strict).length).toBe(true) // 20 bytes
  })

  it('counts a multi-byte password in bytes against the minimum', () => {
    // 'ب' is 2 bytes: 4 of them are 8 bytes, which meets 8 though it is 4 characters.
    expect(evaluatePasswordPolicy('ببب', '', RELAXED).length).toBe(false) // 6 bytes
    expect(evaluatePasswordPolicy('بببب', '', RELAXED).length).toBe(true) // 8 bytes
  })

  it('keeps the 72 byte ceiling whatever the minimum is', () => {
    const lowest = { ...RELAXED, min_length: 8 }
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(68), '', lowest).length).toBe(true) // 72 bytes
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(69), '', lowest).length).toBe(false) // 73 bytes
    const highest = { ...RELAXED, min_length: 72 }
    expect(evaluatePasswordPolicy('Aa1!' + 'x'.repeat(68), '', highest).length).toBe(true)
  })

  // RF 1: 37 Arabic letters are 74 bytes. The server answers a field error for it, never a 500, and
  // the list must say so before it is asked, under any policy.
  it.each([
    ['the default policy', DEFAULT_PASSWORD_POLICY],
    ['a tenant policy with the lowest minimum', RELAXED],
  ])('fails 37 Arabic letters on length, which is 74 bytes, under %s (RF 1)', (_name, policy) => {
    const arabic = 'ب'.repeat(37)
    expect(new TextEncoder().encode(arabic).length).toBe(74)
    expect(evaluatePasswordPolicy(arabic, arabic, policy).length).toBe(false)
    expect(failingField(arabic, arabic, policy)).toBe('password')
    // 36 of them are 72 bytes: at the ceiling, so length holds.
    expect(evaluatePasswordPolicy('ب'.repeat(36), '', policy).length).toBe(true)
  })

  it('reads a class the policy does not ask for as met, whatever the password holds', () => {
    const noClasses = { ...RELAXED, require_upper: false, require_lower: false, require_digit: false }
    expect(evaluatePasswordPolicy('12345678', '12345678', noClasses)).toEqual({
      length: true, upper: true, lower: true, digit: true, special: true, match: true,
    })
    expect(evaluatePasswordPolicy('abcdefgh', '', { ...RELAXED, require_upper: false, require_digit: false }).upper).toBe(true)
  })

  it('still fails a class the policy asks for', () => {
    expect(evaluatePasswordPolicy('abcdefg1', '', RELAXED).upper).toBe(false)
    expect(evaluatePasswordPolicy('Abcdefgh', '', RELAXED).digit).toBe(false)
    expect(evaluatePasswordPolicy('Abcdefg1', '', { ...RELAXED, require_special: true }).special).toBe(false)
  })

  it('treats a missing policy as the default', () => {
    for (const [pw, confirm] of [[GOOD, GOOD], ['Abcdefg1', 'Abcdefg1'], ['', ''], ['Abcdefghij1?', 'x']]) {
      expect(evaluatePasswordPolicy(pw, confirm)).toEqual(evaluatePasswordPolicy(pw, confirm, DEFAULT_PASSWORD_POLICY))
      expect(failingField(pw, confirm)).toBe(failingField(pw, confirm, DEFAULT_PASSWORD_POLICY))
    }
  })

  it('still needs both fields equal under any policy', () => {
    expect(evaluatePasswordPolicy('Abcdefg1', 'Abcdefg', RELAXED).match).toBe(false)
    expect(failingField('Abcdefg1', 'Abcdefg', RELAXED)).toBe('confirm')
  })
})
