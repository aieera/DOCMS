// Up to two initials for an avatar: the first grapheme of each of the first
// two whitespace-separated words, Latin letters upper-cased. A grapheme (not a
// UTF-16 unit) so an emoji or a base letter plus combining accent is not cut
// in half; Arabic and other scripts have no case, so upper-casing leaves them
// as they are.
//
// Invisible format characters (Unicode Cf: bidi marks and isolates such as
// isolate() adds, zero-width space, BOM, soft hyphen) are not letters and would
// each be a grapheme of their own, so they are removed before the name is split
// into words. The zero-width joiner (U+200D) is also Cf but glues emoji
// sequences together (a woman + ZWJ + laptop is one grapheme), so it is kept
// inside a word and dropped only where it would start one.

// tsconfig targets ES2020, whose lib has no Intl.Segmenter (ES2022), so the
// slice of it used here is typed locally. Engines without it fall back to
// Array.from, which splits by code point.
interface GraphemeSegmenter {
  segment(input: string): Iterable<{ segment: string }>
}
type GraphemeSegmenterCtor = new (
  locales?: string | string[],
  options?: { granularity: 'grapheme' },
) => GraphemeSegmenter

let segmenter: GraphemeSegmenter | null | undefined

function firstGrapheme(word: string): string {
  if (segmenter === undefined) {
    const Ctor = (Intl as unknown as { Segmenter?: GraphemeSegmenterCtor }).Segmenter
    segmenter = Ctor ? new Ctor(undefined, { granularity: 'grapheme' }) : null
  }
  if (segmenter) {
    for (const { segment } of segmenter.segment(word)) return segment
    return ''
  }
  return Array.from(word)[0] ?? ''
}

// Every Cf character except U+200D ZERO WIDTH JOINER.
const FORMAT_CHARS = /(?!\u200D)\p{Cf}/gu

// The first grapheme of the upper-cased first grapheme: case mapping can expand
// a letter ("ß" -> "SS"), and an initial is one letter.
function initialOf(word: string): string {
  return firstGrapheme(firstGrapheme(word).toLocaleUpperCase('en'))
}

export function initialsOf(name: string | null | undefined): string {
  if (!name) return ''
  const words = name
    .replace(FORMAT_CHARS, '')
    .split(/\s+/)
    .map((word) => word.replace(/^\u200D+/, ''))
    .filter(Boolean)
    .slice(0, 2)
  return words.map(initialOf).join('')
}
