// Names for the "Keep both" choice of the upload name-conflict dialog: a second file with the same
// name becomes "report (2).pdf", then "report (3).pdf", and so on.

/** The comparison key of a file name: composed accents, no case, no surrounding space. */
const key = (name: string) => name.trim().normalize('NFC').toLowerCase()

/** True when two file names are the same name as far as a folder listing is concerned. */
export const isSameName = (a: string, b: string): boolean => key(a) === key(b)

/** The extension is what follows the last dot, if that dot is not the first character. */
function split(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: '' }
}

/**
 * A file name fit for a sentence: at most `max` characters, the start, an ellipsis, then the end
 * with its extension. A name can be 255 characters with no space in it, and in a toast or a dialog
 * the words around it are the message. Keep the whole name in a `title`, or in the markup, nearby.
 */
export function shortFileName(name: string, max = 60): string {
  // By code point, so an emoji is never cut in half.
  const chars = Array.from(name)
  if (chars.length <= max) return name
  const tail = Math.min(Array.from(split(name).ext).length + 8, Math.floor(max / 2))
  return `${chars.slice(0, max - 1 - tail).join('')}…${chars.slice(-tail).join('')}`
}

/** "report.pdf" with 2 is "report (2).pdf". */
export function numberedName(name: string, n: number): string {
  const { stem, ext } = split(name)
  return `${stem} (${n})${ext}`
}

// A stem that already ends in " (n)" (a copy made earlier): the next copy counts on from the
// original instead of stacking a second counter.
const COUNTER = /^(.*\S) \((\d+)\)$/

/** The name without its extension or its copy counter: "report (2).pdf" is "report". */
export function baseStem(name: string): string {
  const { stem } = split(name)
  return COUNTER.exec(stem)?.[1] ?? stem
}

/**
 * The first "name (n).ext", n from 2, that is not among `taken`.
 * `taken` holds the names that already exist in the folder, including `name` itself.
 */
export function nextFreeName(name: string, taken: Iterable<string>): string {
  const { ext } = split(name)
  const base = baseStem(name)
  const used = new Set(Array.from(taken, key))
  for (let n = 2; ; n += 1) {
    const candidate = `${base} (${n})${ext}`
    if (!used.has(key(candidate))) return candidate
  }
}
