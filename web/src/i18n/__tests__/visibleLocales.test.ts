import { describe, it, expect, afterEach, vi } from 'vitest'
import { visibleLocales } from '../index'

// QA SD-07: the Arabic catalogue is not complete, so the picker offers it
// only behind VITE_INCOMPLETE_LOCALES=true, or to a user already on it.
describe('visibleLocales', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('flag unset', () => {
    it('offers English only to an English user', () => {
      expect(visibleLocales('en')).toEqual(['en'])
    })

    it('keeps Arabic listed for a user already on it', () => {
      expect(visibleLocales('ar')).toEqual(['en', 'ar'])
    })

    it('treats a regional Arabic tag as Arabic', () => {
      expect(visibleLocales('ar-EG')).toEqual(['en', 'ar'])
    })

    it('never offers a locale outside the supported set', () => {
      expect(visibleLocales('fr')).toEqual(['en'])
    })
  })

  describe('flag set', () => {
    it('offers Arabic to an English user, in order', () => {
      vi.stubEnv('VITE_INCOMPLETE_LOCALES', 'true')
      expect(visibleLocales('en')).toEqual(['en', 'ar'])
    })

    it('is read at call time, not at import', () => {
      expect(visibleLocales('en')).toEqual(['en'])
      vi.stubEnv('VITE_INCOMPLETE_LOCALES', 'true')
      expect(visibleLocales('en')).toEqual(['en', 'ar'])
    })

    it('does not add anything but en and ar', () => {
      vi.stubEnv('VITE_INCOMPLETE_LOCALES', 'true')
      expect(visibleLocales('fr')).toEqual(['en', 'ar'])
    })
  })
})
