import { describe, expect, it } from 'vitest'

import { OWN_NAME, languageNameIn, languageOptionLabel } from '../languageNames'

describe('languageOptionLabel', () => {
  it('is the own name alone for the UI language', () => {
    expect(languageOptionLabel('en', 'en')).toBe('English')
    expect(languageOptionLabel('ar', 'ar')).toBe('العربية')
  })

  it('adds the name in the UI language for the other one', () => {
    expect(languageOptionLabel('ar', 'en')).toBe('العربية (Arabic)')
    expect(languageOptionLabel('en', 'ar')).toBe('English (الإنجليزية)')
  })

  it('reads the language of a tag that carries a region or is not a real one', () => {
    expect(languageOptionLabel('ar', 'en-US')).toBe('العربية (Arabic)')
    expect(languageOptionLabel('ar', 'en-XA')).toBe('العربية (Arabic)')
  })

  it('falls back to the own name for a UI language the engine cannot name', () => {
    expect(languageOptionLabel('ar', '')).toBe('العربية (Arabic)')
    expect(languageOptionLabel('ar', '!!')).toBe('العربية')
  })
})

describe('languageNameIn', () => {
  it('names a language in another, and is null for what it cannot name', () => {
    expect(languageNameIn('en-u-nu-latn', 'fr')).toBe('French')
    expect(languageNameIn('!!', 'fr')).toBeNull()
    expect(languageNameIn('en', '***')).toBeNull()
  })

  it('keeps the own names the header picker shows', () => {
    expect(OWN_NAME).toEqual({ en: 'English', ar: 'العربية' })
  })
})
