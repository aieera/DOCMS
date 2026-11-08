import { intlLocale } from '@/lib/formatters'
import { languageNameIn } from '@/lib/languageNames'

import { languageLabel } from './LanguageBadge'

/**
 * A language's name in the UI language ("French", «الفرنسية») from its code. A code `Intl` cannot
 * name (it throws on a malformed tag) falls back to the English label, then to the code itself.
 */
export function languageName(code: string): string {
  return languageNameIn(intlLocale(), code) ?? languageLabel(code)
}
