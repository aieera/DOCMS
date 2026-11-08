import { describe, it, expect } from 'vitest'
import { initialsOf } from '@/lib/initials'
import { isolate } from '@/lib/bidi'

describe('initialsOf()', () => {
  it.each([
    ['Amal Haddad', 'AH'],
    ['amal', 'A'],
    ['Mary Ann Lee', 'MA'],
    ['  ', ''],
    ['', ''],
    ['محمد علي', 'مع'],
    ['Émile zola', 'ÉZ'],
  ])('%j -> %j', (name, initials) => {
    expect(initialsOf(name)).toBe(initials)
  })

  it('returns an empty string for null and undefined', () => {
    expect(initialsOf(null)).toBe('')
    expect(initialsOf(undefined)).toBe('')
  })

  it('splits on any whitespace and ignores leading, trailing and repeated gaps', () => {
    expect(initialsOf('  amal \t  haddad\n')).toBe('AH')
  })

  it('takes a whole grapheme, not half of a surrogate pair or a combining sequence', () => {
    // U+1F600 is two UTF-16 units; "e" + U+0301 is one grapheme of two code points.
    expect(initialsOf('\u{1F600} smile')).toBe('\u{1F600}S')
    expect(initialsOf('émile zola')).toBe('ÉZ')
  })

  it('leaves non-Latin scripts untouched', () => {
    expect(initialsOf('محمد')).toBe('م')
    expect(initialsOf('李 雷')).toBe('李雷')
  })

  describe('invisible format characters', () => {
    it('ignores a leading bidi mark (U+200F) instead of returning it as the initial', () => {
      expect(initialsOf('\u200FAmal Haddad')).toBe('AH')
      expect(initialsOf('Amal \u200FHaddad')).toBe('AH')
      expect(initialsOf('\u200EAmal')).toBe('A')
    })

    it('ignores the isolates that isolate() wraps a name in', () => {
      expect(initialsOf(isolate('Amal Haddad'))).toBe('AH')
      expect(initialsOf(isolate('Amal'))).toBe('A')
      expect(initialsOf(isolate('أمل حداد'))).toBe('أح')
    })

    it('ignores a zero-width space and other invisible leaders', () => {
      expect(initialsOf('\u200BAmal Haddad')).toBe('AH')
      expect(initialsOf('\uFEFFAmal')).toBe('A') // byte-order mark
      expect(initialsOf('\u00ADAmal')).toBe('A') // soft hyphen
    })

    it('keeps a zero-width joiner inside an emoji sequence as part of one initial', () => {
      // Woman + ZWJ + laptop is a single grapheme of three code points.
      expect(initialsOf('\u{1F469}\u200D\u{1F4BB} Dev')).toBe('\u{1F469}\u200D\u{1F4BB}D')
    })

    it('drops a stray zero-width joiner at the start of a word', () => {
      expect(initialsOf('\u200DAmal')).toBe('A')
    })

    it('returns an empty string for a name that is only format characters', () => {
      expect(initialsOf('\u200F')).toBe('')
      expect(initialsOf('\u2068\u2069')).toBe('')
      expect(initialsOf('\u200B \u200F\u2068 \u200D')).toBe('')
    })
  })

  describe('case mapping', () => {
    it('takes one grapheme from an upper-cased letter that expands (the sharp s)', () => {
      // "ß".toUpperCase() is "SS"; an initial is one letter.
      expect(initialsOf('ßa b')).toBe('SB')
      expect(initialsOf('ß')).toBe('S')
    })
  })
})
