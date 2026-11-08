import { describe, it, expect } from 'vitest'

import { evaluatePasswordPolicy, failingField, passwordMeetsPolicy, PASSWORD_SPECIALS } from '../passwordPolicy'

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
