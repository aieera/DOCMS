// Bidi isolation for values placed where markup cannot go: an aria-label, a
// title, a chart label, a sentence built for a toast or a highlight (spec SP1
// §9.6). U+2068 FIRST STRONG ISOLATE ... U+2069 POP DIRECTIONAL ISOLATE keeps a
// user value (a name in the other script, digits, punctuation) from reordering
// the sentence around it. In markup use dir="auto" or <bdi> instead.
// The empty string stays empty so an absent value adds no invisible characters.
export function isolate(s: string): string {
  return s === '' ? s : `\u2068${s}\u2069`
}

/**
 * A formatted count, with its "+" when there are more than the list holds ("50+"), as one
 * LTR unit: U+2066 LRI ... U+2069 PDI. In an RTL sentence the
 * digits stay LTR, but a trailing "+" is a neutral character that takes the sentence's
 * direction and lands in front of them ("+50"); the isolate keeps "50+" whole. A count that is
 * the whole story (`more` false) is returned as formatted: plain digits need no isolate.
 *
 * Pass it through the interpolation (`{{figure}}`), formatted with `formatNumber` first; keep
 * `count` in the options as well where the string is a plural.
 */
export function isolateCount(formatted: string, more: boolean): string {
  return more ? `\u2066${formatted}+\u2069` : formatted
}

/**
 * A value that must read left to right whatever the sentence around it is, as one unit: U+2066 LRI
 * ... U+2069 PDI. For a figure with a neutral sign ("+3"), where in an RTL sentence the "+" would
 * take the sentence's direction and land behind the digits. Like `isolate`, the empty string stays
 * empty. Pass it through an interpolation (`{{figure}}`), never into markup (use `dir="ltr"` there).
 */
export function isolateLtr(s: string): string {
  return s === '' ? s : `\u2066${s}\u2069`
}

/** A piece of text, and whether it must read left to right as one unit. */
export type BidiRun = { text: string; ltr: boolean }

// Values that keep their own order, left to right, whatever the sentence around them is. In order
// of precedence at a position: a link, an email, an IBAN, a number with a leading "+", a file
// name, digit groups. Each is a candidate; `ltrRuns` keeps or drops it.
const LTR_TOKEN = new RegExp(
  [
    String.raw`(?:https?:\/\/|www\.)[^\s<>"'\u060C\u061B]+`,
    String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`,
    String.raw`\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?\d{1,3})?\b`,
    String.raw`(?<![\w+])\+\d[\d \u00A0().\-]*\d`,
    String.raw`\b[A-Za-z0-9][\w.\-()]*\.[A-Za-z][A-Za-z0-9]{1,4}(?!\w)`,
    String.raw`(?<![\w+])\(?\d{1,5}\)?(?:[ \u00A0.\-]\(?\d{1,5}\)?)+(?!\w)`,
  ].join('|'),
  'g',
)

/** Sentence punctuation a link does not end with: it goes back to the text around it. */
const LINK_TAIL = /[.,;:!?)\]}'"\u060C\u061B]+$/

const FILE_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'ppt', 'pptx', 'csv', 'txt', 'rtf', 'odt', 'ods',
  'odp', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp', 'svg', 'heic', 'zip', 'rar',
  'msg', 'eml', 'xml', 'json', 'html', 'htm', 'md', 'mp4', 'mov', 'mp3', 'wav', 'dwg', 'vsdx',
])

/** The part of a candidate that is kept as one LTR unit, or '' when it is ordinary text. */
function ltrPart(candidate: string): string {
  if (/^(?:https?:\/\/|www\.)/i.test(candidate)) return candidate.replace(LINK_TAIL, '')
  if (candidate.includes('@') || candidate.startsWith('+') || /^[A-Z]{2}\d{2}/.test(candidate)) return candidate
  const ext = /\.([A-Za-z][A-Za-z0-9]{1,4})$/.exec(candidate)
  if (ext) return FILE_EXTENSIONS.has(ext[1].toLowerCase()) ? candidate : ''
  // Digit groups (a phone number, a TRN, a date): short ones ("3 12", "1.2.3") are ordinary.
  return (candidate.match(/\d/g)?.length ?? 0) >= 7 ? candidate : ''
}

/**
 * Splits user or server text into runs, marking the values that must read left to right as one
 * unit: phone numbers, emails, links, IBANs, TRN-like digit groups, and file names that start in
 * Latin script. In an Arabic sentence a phone number's groups and its leading "+" would otherwise
 * take the sentence's direction ("+971 55 808 6462" read "6462 808 55 971+").
 *
 * The text is only cut, never parsed as markup: render the runs as React text (`<BidiText>`),
 * holding each `ltr` run in `<bdi dir="ltr">`. Joining the runs gives back the input exactly.
 */
export function ltrRuns(text: string): BidiRun[] {
  const runs: BidiRun[] = []
  let plain = ''
  let last = 0
  for (const m of text.matchAll(LTR_TOKEN)) {
    const start = m.index ?? 0
    const kept = ltrPart(m[0])
    if (!kept) continue
    plain += text.slice(last, start)
    if (plain) runs.push({ text: plain, ltr: false })
    runs.push({ text: kept, ltr: true })
    plain = ''
    last = start + kept.length
  }
  plain += text.slice(last)
  if (plain) runs.push({ text: plain, ltr: false })
  return runs
}
