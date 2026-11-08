// The count convention for catalogue strings (spec SP1 section 9.7: numbers
// only via formatNumber).
//
// A plural key interpolates its count through the `number` formatter:
//
//   "count_one":   "{{count, number}} selected",
//   "count_other": "{{count, number}} selected"
//
// i18next still picks the plural form from the numeric `count`; only the digits
// printed go through formatNumber, so 1234 reads "1,234" and Arabic keeps Latin
// digits. i18next's stock `number` formatter is Intl.NumberFormat on the bare
// language tag, which prints Arabic-Indic digits for a region-tagged locale
// (ar-SA, ar-EG; the language detector can hand i18n one) and for plain `ar` on
// older ICU, ignoring the app's Latin-digits rule. It is replaced here rather
// than a second name being added next to that trap. The replacement takes the value only: formatter options
// such as `number(minimumFractionDigits: 2)` are not honoured, so a string that
// needs them formats in code with formatNumber(n, opts). `count` must be a
// number (i18next does not pluralise a numeric string).
//
// Registration needs an initialised instance, and this module imports
// lib/formatters, which imports the i18n module, so it cannot run from
// initI18n itself without an import cycle. The two places that initialise i18n
// call it: main.tsx and src/test/setup.ts.
import i18n from '@/i18n'
import { formatNumber } from '@/lib/formatters'

export function registerNumberFormat(instance: typeof i18n = i18n): void {
  instance.services.formatter?.add('number', (value: number | string) => formatNumber(value))
}
