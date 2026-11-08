// What the app calls a language. One place for the header's picker, Preferences and the document
// language badges, so the names and the cached `Intl.DisplayNames` exist once.
import type { SupportedLocale } from '@/i18n'

/** Each UI language in its own script, in every UI language: a user who landed in the wrong one can still find theirs. */
export const OWN_NAME: Record<SupportedLocale, string> = {
  en: 'English',
  ar: 'العربية',
}

const namers = new Map<string, Intl.DisplayNames | null>()

/**
 * `code`'s name in the language of `locale` (an Intl tag, `intlLocale()` for the UI), or null when the
 * engine has no namer for it or can't name the code. One namer per locale, made on first use.
 */
export function languageNameIn(locale: string, code: string): string | null {
  let namer = namers.get(locale)
  if (namer === undefined) {
    try {
      const locales = [locale]
      namer = new Intl.DisplayNames(locales, { type: 'language' })
    } catch {
      namer = null // an engine without the API, or a tag it does not know
    }
    namers.set(locale, namer)
  }
  try {
    return namer?.of(code) ?? null
  } catch {
    return null // a code that is no language tag
  }
}

/**
 * Preferences' option for a UI language: "العربية (Arabic)", its own name then its name in the UI
 * language when the two differ; for the UI language itself the own name alone ("English" in English).
 */
export function languageOptionLabel(code: SupportedLocale, uiLng: string): string {
  const own = OWN_NAME[code]
  const named = languageNameIn((uiLng || 'en').split('-')[0], code)
  return named && named !== own ? `${own} (${named})` : own
}
