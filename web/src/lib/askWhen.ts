import i18n from '@/i18n'
import { intlLocale } from '@/lib/formatters'

const DAY_MS = 86_400_000

// Whole local calendar days from `a` to `b`. Comparing the local y/m/d at UTC (not the raw
// timestamps) keeps the answer exact across a DST change, as taskDue.ts does.
const localDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS

// One formatter per locale and shape: construction is the expensive part and a list calls this per row.
const dateFmts = new Map<string, Intl.DateTimeFormat>()
function dateFmt(shape: 'time' | 'day' | 'dayYear'): Intl.DateTimeFormat {
  const locale = intlLocale()
  const key = `${locale}|${shape}`
  let f = dateFmts.get(key)
  if (!f) {
    const opts: Record<typeof shape, Intl.DateTimeFormatOptions> = {
      time: { hour: 'numeric', minute: '2-digit' },
      day: { month: 'short', day: 'numeric' },
      dayYear: { month: 'short', day: 'numeric', year: 'numeric' },
    }
    f = new Intl.DateTimeFormat(locale, opts[shape])
    dateFmts.set(key, f)
  }
  return f
}

const relFmts = new Map<string, Intl.RelativeTimeFormat>()
function yesterday(): string {
  const locale = intlLocale()
  let f = relFmts.get(locale)
  if (!f) {
    f = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
    relFmts.set(locale, f)
  }
  const text = f.format(-1, 'day')
  // The word stands alone as a label ("Yesterday", as on the artboard); only a Latin script has a
  // case to change, so Arabic «أمس» is left exactly as Intl wrote it.
  return /^\p{Script=Latin}/u.test(text) ? text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) : text
}

/**
 * When a past question was last updated, for the Ask history list: the time of day for today, the
 * day word for yesterday, the short date this year, the date with its year before that. Days are
 * the reader's local calendar days. An empty or unparsable timestamp (a conversation adopted a
 * moment ago has no `updated_at` yet) reads "Just now". Dates are in the app's language, Latin digits.
 */
export function askWhen(updatedAt: string, now: Date = new Date()): string {
  const d = new Date(updatedAt)
  if (!updatedAt || !Number.isFinite(d.getTime())) return i18n.t('ask.just_now', { ns: 'common' })

  const daysAgo = localDay(now) - localDay(d)
  if (daysAgo === 0) return dateFmt('time').format(d)
  if (daysAgo === 1) return yesterday()
  return dateFmt(d.getFullYear() === now.getFullYear() ? 'day' : 'dayYear').format(d)
}
