import { intlLocale } from '@/lib/formatters'

// One collator per locale and option shape. Building an Intl.Collator is far dearer than
// comparing with one, and a list sort asks for it every time the list or the language changes.
const collators = new Map<string, Intl.Collator>()

/**
 * The collator for `locale` (the UI language by default, with Latin digits: see
 * `intlLocale`). Names sort in the language's own alphabet, accented Latin letters sit
 * with their base letters. Built once per locale and options and shared: the options are
 * part of the cache key, so `getCollator(l)` and `getCollator(l, { numeric: true })` never
 * share a collator (same rule as the number formatters in `formatters.ts`).
 */
export function getCollator(locale: string = intlLocale(), opts?: Intl.CollatorOptions): Intl.Collator {
  const key = `${locale}|${opts ? JSON.stringify(opts) : ''}`
  let collator = collators.get(key)
  if (!collator) {
    collator = new Intl.Collator(locale, opts)
    collators.set(key, collator)
  }
  return collator
}
