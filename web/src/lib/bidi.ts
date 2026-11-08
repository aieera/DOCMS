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
