import { describe, it, expect } from 'vitest'

import { digitsOnly, formatSecret, isSixDigits, normalizeOtp, normalizeRecoveryCode } from '../authCodes'

// By code point: these are invisible, or look like a plain hyphen, in source.
const char = (codePoint: number) => String.fromCodePoint(codePoint)
const LRM = char(0x200e)
const RLM = char(0x200f)
const ALM = char(0x061c)
const FSI = char(0x2068)
const PDI = char(0x2069)
const ZERO_WIDTH_SPACE = char(0x200b)
const WORD_JOINER = char(0x2060)
const SOFT_HYPHEN = char(0x00ad)

// The server's alphabet (mfa.go:668): nothing here may change a code it issued.
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

describe('normalizeOtp', () => {
  it('drops whitespace', () => {
    expect(normalizeOtp('123 456')).toBe('123456')
    expect(normalizeOtp(' 12\t34\n56\u00a0')).toBe('123456')
  })

  it('turns an Arabic keyboard\'s digits into the ASCII the server compares (PF-24)', () => {
    expect(normalizeOtp('١٢٣٤٥٦')).toBe('123456')
    expect(normalizeOtp('۱۲۳ ۴۵۶')).toBe('123456')
    expect(normalizeOtp('٠٩۰۹')).toBe('0909')
  })
})

describe('text pasted from an RTL message', () => {
  it.each([
    ['a leading LRM', `${LRM}123456`],
    ['a trailing RLM', `123456${RLM}`],
    ['an ALM', `${ALM}123456`],
    ['FSI and PDI around it', `${FSI}123456${PDI}`],
    ['marks between the digits', `123${LRM}456`],
    ['a zero-width space', `123${ZERO_WIDTH_SPACE}456`],
    ['a word joiner', `123${WORD_JOINER}456`],
    ['marks around Arabic digits', `${RLM}١٢٣٤٥٦${LRM}`],
  ])('normalizeOtp drops %s', (_name, pasted) => {
    expect(normalizeOtp(pasted)).toBe('123456')
  })

  it.each([
    ['a leading LRM', `${LRM}ABCD2345`],
    ['FSI and PDI around it', `${FSI}ABCD2345${PDI}`],
    ['a soft hyphen', `ABCD${SOFT_HYPHEN}2345`],
  ])('normalizeRecoveryCode drops %s', (_name, pasted) => {
    expect(normalizeRecoveryCode(pasted)).toBe('ABCD2345')
  })

  it.each([
    ['ASCII', 0x002d],
    ['hyphen', 0x2010],
    ['non-breaking', 0x2011],
    ['figure dash', 0x2012],
    ['en dash', 0x2013],
    ['em dash', 0x2014],
    ['fullwidth', 0xff0d],
  ])('normalizeRecoveryCode drops a %s hyphen', (_name, hyphen) => {
    expect(normalizeRecoveryCode(`abcd${char(hyphen)}2345`)).toBe('ABCD2345')
  })
})

describe('a valid code stays as it is', () => {
  it('in normalizeOtp', () => {
    expect(normalizeOtp('123456')).toBe('123456')
    expect(normalizeOtp('0123456789')).toBe('0123456789')
  })

  it('in normalizeRecoveryCode, for every character the server can issue', () => {
    expect(normalizeRecoveryCode(RECOVERY_ALPHABET)).toBe(RECOVERY_ALPHABET)
    expect(normalizeRecoveryCode(RECOVERY_ALPHABET.toLowerCase())).toBe(RECOVERY_ALPHABET)
  })
})

describe('digitsOnly (PF-24: the filter of a digits-only code box)', () => {
  it('keeps digits, after mapping them, and nothing else', () => {
    expect(digitsOnly('١٢٣-456x')).toBe('123456')
    expect(digitsOnly('abc')).toBe('')
  })
})

describe('normalizeRecoveryCode', () => {
  it('drops whitespace and hyphens and upper-cases', () => {
    expect(normalizeRecoveryCode(' abcd-efgh ')).toBe('ABCDEFGH')
  })

  it('maps Arabic digits: the alphabet has 2 to 9 (mfa.go:668)', () => {
    expect(normalizeRecoveryCode('abcd-٢٣٤٥')).toBe('ABCD2345')
    expect(normalizeRecoveryCode('abcd-۲۳۴۵')).toBe('ABCD2345')
  })
})

describe('isSixDigits', () => {
  it('takes six ASCII digits and nothing else', () => {
    expect(isSixDigits('123456')).toBe(true)
    expect(isSixDigits('12345')).toBe(false)
    expect(isSixDigits('1234567')).toBe(false)
    expect(isSixDigits('12345a')).toBe(false)
    expect(isSixDigits('')).toBe(false)
  })
})

describe('formatSecret', () => {
  it('groups by four, and leaves a short tail as it is', () => {
    expect(formatSecret('ABCDEFGHIJKL')).toBe('ABCD EFGH IJKL')
    expect(formatSecret('ABCDEF')).toBe('ABCD EF')
    expect(formatSecret('')).toBe('')
  })
})
