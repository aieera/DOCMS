import { Fragment } from 'react'

import { ltrRuns } from '@/lib/bidi'

/**
 * User or server text, with each value that must read left to right held in `<bdi dir="ltr">`:
 * phone numbers, emails, links, IBANs, TRN-like digit groups and Latin file names (`ltrRuns`).
 *
 * In an Arabic sentence a phone number's leading "+" and its digit groups take the sentence's
 * direction, so "+971 55 808 6462" read "6462 808 55 971+". ADR 0107's CSS covers a value that is
 * a whole element (a `font-mono` span, a `tel:` link); this covers one inside running text: a
 * notification body, a comment, a task title, a description, an entity value.
 *
 * The text is rendered as React text, never parsed as markup, and stored data is untouched. Use
 * it inside the element that carries the text's own direction (`dir="auto"`); a string headed for
 * an attribute or a toast takes `isolateLtr` instead.
 */
export function BidiText({ text }: { text: string | null | undefined }) {
  if (!text) return null
  return (
    <>
      {ltrRuns(text).map((run, i) =>
        run.ltr ? (
          <bdi key={i} dir="ltr">
            {run.text}
          </bdi>
        ) : (
          <Fragment key={i}>{run.text}</Fragment>
        ),
      )}
    </>
  )
}
