import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

// A private-use code point: never part of a translation, so it marks where the
// value goes without colliding with the sentence around it.
const MARK = '\uE000'

type BdiSentenceProps = {
  /** A `common` key whose text interpolates `{{<name>}}`. */
  i18nKey: string
  /** The interpolation variable the value fills (`pct`, `date`, `q`). */
  name: string
  /** The already formatted value: a percentage, a date, a user-typed query. */
  value: string
  /** Any other variables of the key (a plural `count`). */
  values?: Record<string, unknown>
  className?: string
}

/**
 * A translated sentence with one interpolated value held in `<bdi>`.
 *
 * "42% of library" or "Created Oct 27, 2026" inside an Arabic sentence would
 * reorder around the digits or the Latin run without it. The catalogue keeps
 * its plain `{{pct}}` text (no markup for translators), so the sentence is
 * translated with a marker in the value's place and split there. A text with
 * no `{{<name>}}` (or a missing key) comes out as it is.
 *
 * `name` is passed to i18next as an interpolation option, so it must not be one
 * of i18next's own option keys (`count`, `context`, `defaultValue`, `ns`, `lng`,
 * ...): use the variable name the catalogue string uses (`pct`, `date`, `q`).
 */
export function BdiSentence({ i18nKey, name, value, values, className }: BdiSentenceProps) {
  const { t } = useTranslation('common')
  const [head, ...tail] = String(t(i18nKey, { ...values, [name]: MARK })).split(MARK)
  return (
    <>
      {head}
      {tail.map((rest, i) => (
        <Fragment key={i}>
          <bdi className={className}>{value}</bdi>
          {rest}
        </Fragment>
      ))}
    </>
  )
}
