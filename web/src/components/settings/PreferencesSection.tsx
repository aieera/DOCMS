import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { updateLocale } from '@/api/auth'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select'
import { applyDocumentDir, SUPPORTED_LOCALES, visibleLocales, type SupportedLocale } from '@/i18n'
import { isolate } from '@/lib/bidi'
import { getDateFormatPref, setDateFormatPref, type DateFormatPref } from '@/lib/dateFormatPref'
import { languageOptionLabel } from '@/lib/languageNames'
import { formatDateAs } from '@/lib/formatters'
import { useAuthStore } from '@/store/authStore'

import { SettingsCard } from './SettingsCard'
import { SettingsField } from './SettingsField'
import { ThemeCards } from './ThemeCards'
import { useRegisterDraft } from './useSettingsDraft'

const DATE_FORMATS: readonly DateFormatPref[] = ['auto', 'dmy', 'iso']

// A value of the draft and what the device holds now (the baseline). Dirty is their difference,
// worked out from this local state alone: a save moves the baseline in the same step it ends, so
// the bar goes from saving to saved without passing through dirty.
interface Value<T> {
  base: T
  draft: T
}

// The UI language as one of ours: 'en-US' is 'en', and anything else is 'en' too.
function supportedLocale(lng: string | undefined): SupportedLocale {
  const base = (lng ?? 'en').split('-')[0]
  return SUPPORTED_LOCALES.find((l) => l === base) ?? 'en'
}

/**
 * The Preferences section of My settings (SP6 spec 5.4): language and date format are values of the
 * page's draft; the theme applies at once and is not (ThemeCards).
 *
 * Save does the date format first, then the language. The format is per device and cannot fail, so
 * its baseline moves at once; if the language then fails (the server refuses, or the network is
 * down), the device already has the new format and Discard must not show the old one. Only the
 * language stays dirty, and a retry repeats only that.
 */
export function PreferencesSection() {
  const { t, i18n } = useTranslation('common')
  const updateUser = useAuthStore((s) => s.updateUser)

  const uiLang = supportedLocale(i18n.language)
  const [lang, setLang] = useState<Value<SupportedLocale>>({ base: uiLang, draft: uiLang })
  const [date, setDate] = useState<Value<DateFormatPref>>(() => {
    const pref = getDateFormatPref()
    return { base: pref, draft: pref }
  })

  // Someone else changed the language (the header's picker): this section follows it, in the render
  // that sees the change (as SettingsPageView follows its section). An unsaved choice of the user's
  // stays, unless it is now the language on screen. During a save too: the header's flip moves the
  // baseline at once, and the save's own step below then finds the two agree.
  const [followed, setFollowed] = useState(uiLang)
  if (followed !== uiLang) {
    setFollowed(uiLang)
    setLang((l) => (l.base === uiLang ? l : { base: uiLang, draft: l.draft === l.base ? uiLang : l.draft }))
  }

  useRegisterDraft({
    id: 'preferences',
    section: 'preferences',
    dirty: lang.draft !== lang.base || date.draft !== date.base,
    save: async () => {
      const sentDate = date.draft
      const sentLang = lang.draft
      if (sentDate !== date.base) {
        setDateFormatPref(sentDate)
        setDate((d) => ({ ...d, base: sentDate }))
      }
      if (sentLang !== lang.base) {
        // The language on screen changes only once the server has it: a refused save leaves the page
        // as it was, with the draft kept for another try. The baseline moves last, after the screen
        // has: moved first, the follow above would read the gap as someone else's change and pull it
        // back to the old language for a render.
        await updateLocale(sentLang, { suppressErrorToast: true })
        await i18n.changeLanguage(sentLang)
        applyDocumentDir(sentLang)
        updateUser({ locale: sentLang })
        setLang((l) => ({ ...l, base: sentLang }))
      }
    },
    discard: () => {
      setLang((l) => ({ ...l, draft: l.base }))
      setDate((d) => ({ ...d, draft: d.base }))
    },
  })

  // What each format looks like, from today.
  const today = useMemo(() => new Date(), [])
  const locales = visibleLocales(i18n.language)

  return (
    <SettingsCard title={t('settings.section.preferences')} lead={t('settings.prefs.lead')}>
      <SettingsField label={t('language.label')} labelFor="prefs-language">
        <Select value={lang.draft} onValueChange={(v) => setLang((l) => ({ ...l, draft: supportedLocale(v) }))}>
          <SelectTrigger id="prefs-language" className="max-w-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {locales.map((code) => (
              // In the page's direction: `dir="auto"` drew "(Arabic) العربية" in an English UI.
              <SelectItem key={code} value={code}>
                {languageOptionLabel(code, i18n.language)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsField>

      <SettingsField
        label={t('settings.prefs.theme')}
        labelId="prefs-theme-label"
        help={t('settings.prefs.theme_help')}
      >
        <ThemeCards labelledBy="prefs-theme-label" />
      </SettingsField>

      <SettingsField
        label={t('settings.prefs.date_format')}
        labelFor="prefs-date-format"
        help={t('settings.prefs.date_help')}
        helpId="prefs-date-help"
      >
        <Select
          value={date.draft}
          onValueChange={(v) => setDate((d) => ({ ...d, draft: DATE_FORMATS.find((f) => f === v) ?? d.draft }))}
        >
          <SelectTrigger id="prefs-date-format" aria-describedby="prefs-date-help" className="max-w-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DATE_FORMATS.map((pref) => (
              <SelectItem key={pref} value={pref}>
                {pref === 'auto' ? (
                  <span dir="auto">
                    {t('settings.prefs.date_auto', { example: isolate(formatDateAs('auto', today)) })}
                  </span>
                ) : (
                  // dmy and iso arrive wrapped in LRI...PDI; dir="ltr" keeps them one LTR unit here.
                  <span dir="ltr">{formatDateAs(pref, today)}</span>
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsField>
    </SettingsCard>
  )
}
