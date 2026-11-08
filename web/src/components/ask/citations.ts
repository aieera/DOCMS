import type { Citation } from '@/api/doc-qa'

/**
 * A citation marker's shape: "[2]", or the comma list some models write instead of "[2][3]"
 * ("[2, 3]"). One to three digits, so a bracketed id or year is not a marker, and not followed by
 * "(" (that is a Markdown link label). The service rewrites every marker it keeps as "[n]" (rag.py
 * `_CITE_MARKER_RE`, which also reads ranges and ";" lists in the model's raw text).
 */
const MARKER_SHAPE = /\[(\d{1,3}(?:[ \t]*,[ \t]*\d{1,3})*)\](?!\()/g

/** Code where brackets are never markers (rag.py `_CODE_SPAN_RE`): fenced blocks, an unterminated one running to the end, and inline code. */
const CODE_SPAN = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`/g

/** Python's `\w` over text (letters and digits of any script, and "_"), as the service tests it. */
const WORD_CHAR = /^[\p{L}\p{N}_]$/u
const isWordChar = (ch: string | undefined) => !!ch && WORD_CHAR.test(ch)

export const markerNumbers = (group: string): number[] =>
  group.split(',').map((n) => Number(n.trim()))

/**
 * Whether a bracket glued to a word ("claim[1]") is a citation, as the service decides it (rag.py
 * `_glued_marker_ok`): never when it reads as an index or part of a name.
 *  - the character after "]" is not a word character, "(", "=", "_", nor a "." followed by a word
 *    character ("scan[1].pdf", "arr[1]=", "x[1](", "a[1]b" are code or names);
 *  - the token before "[" (its run of word characters and dots) has no "_" and no "."
 *    ("my_list[1]", "obj.items[1]" are identifiers).
 * `openAt` is the index of "[", `closeEnd` the index just past "]".
 */
export function gluedMarkerOk(text: string, openAt: number, closeEnd: number): boolean {
  const next = text[closeEnd]
  if (isWordChar(next) || next === '(' || next === '=' || next === '_') return false
  if (next === '.' && isWordChar(text[closeEnd + 1])) return false
  let i = openAt
  while (i > 0 && (isWordChar(text[i - 1]) || text[i - 1] === '.')) i -= 1
  const token = text.slice(i, openAt)
  return !token.includes('_') && !token.includes('.')
}

/** One marker in a run of text: where it is (`end` exclusive) and the numbers it cites. */
export interface MarkerMatch {
  start: number
  end: number
  numbers: number[]
}

/**
 * The citation markers in a run of text, with the service's rules (rag.py `_iter_markers`): none
 * inside code, and one glued to a word only if `gluedMarkerOk`. A marker at the very start of the
 * run is not glued (the Markdown renderer hands over one text node at a time, and what precedes a
 * node is markup, never a word character of its own).
 */
export function findMarkers(text: string): MarkerMatch[] {
  const source = text ?? ''
  const code = [...source.matchAll(CODE_SPAN)].map((m) => [m.index, m.index + m[0].length] as const)
  const out: MarkerMatch[] = []
  for (const m of source.matchAll(MARKER_SHAPE)) {
    const start = m.index
    const end = start + m[0].length
    if (code.some(([a, b]) => a <= start && start < b)) continue
    if (isWordChar(source[start - 1]) && !gluedMarkerOk(source, start, end)) continue
    out.push({ start, end, numbers: markerNumbers(m[1]) })
  }
  return out
}

/** Every marker number the answer text uses. */
export function referencedMarkers(text: string): Set<number> {
  const out = new Set<number>()
  for (const m of findMarkers(text)) {
    for (const n of m.numbers) out.add(n)
  }
  return out
}

/**
 * The citations the answer actually cites. The service already returns only those (QA #2, fix/qa-b2:
 * the final list is renumbered 1..k and the text rewritten to match); this is the client's safety net
 * for an older service or a stored conversation, keyed on the text being shown. Citations from before
 * markers existed cannot be matched to the text, so they are all kept.
 */
export function citedCitations(citations: Citation[], text: string): Citation[] {
  if (!citations.some((c) => c.marker != null)) return citations
  const used = referencedMarkers(text)
  return citations.filter((c) => c.marker != null && used.has(c.marker))
}

/** One source chip: a document, every marker that cites it and the pages cited. */
export interface SourceGroup {
  id: string
  title: string
  markers: number[]
  pages: number[]
  workspaceId?: string | null
  /** The first non-empty `section_path` of its citations: the reference a chip shows with no page. */
  sectionPath?: string
}

/**
 * Citations grouped by document, in the order the documents are first cited. A citation without a
 * marker (legacy) is numbered 1, 2, … per document, as the chips always did.
 */
export function groupSources(citations: Citation[], untitled: string): SourceGroup[] {
  const map = new Map<string, SourceGroup>()
  let fallback = 0
  for (const c of citations) {
    let g = map.get(c.document_id)
    if (!g) {
      g = { id: c.document_id, title: '', markers: [], pages: [], workspaceId: c.workspace_id }
      map.set(c.document_id, g)
      if (c.marker == null) g.markers.push(++fallback)
    }
    if (!g.title && c.document_title) g.title = c.document_title
    if (!g.workspaceId && c.workspace_id) g.workspaceId = c.workspace_id
    if (!g.sectionPath && c.section_path) g.sectionPath = c.section_path
    if (c.marker != null && !g.markers.includes(c.marker)) g.markers.push(c.marker)
    if (c.page != null && !g.pages.includes(c.page)) g.pages.push(c.page)
  }
  return [...map.values()].map((g) => ({
    ...g,
    title: g.title || untitled,
    markers: [...g.markers].sort((a, b) => a - b),
    pages: [...g.pages].sort((a, b) => a - b),
  }))
}

/**
 * A chip's page reference, from pages that are unique and ascending (as `groupSources` leaves them):
 * a run of three or more collapses to a range ("3–5"), two stay listed. `kind` is one page or several;
 * `sep` joins the parts, because the list separator differs by language.
 */
export function formatPageRefs(pages: number[], sep = ', '): { kind: 'p' | 'pp'; text: string } | null {
  if (pages.length === 0) return null
  const parts: string[] = []
  let start = 0
  while (start < pages.length) {
    let end = start
    while (pages[end + 1] === pages[end] + 1) end += 1
    if (end - start >= 2) parts.push(`${pages[start]}–${pages[end]}`)
    else parts.push(...pages.slice(start, end + 1).map(String))
    start = end + 1
  }
  return { kind: pages.length === 1 ? 'p' : 'pp', text: parts.join(sep) }
}

/** The last segment of a `section_path` ("Article 5 / Section 5.2" reads "Section 5.2"). */
export function lastSection(path: string): string {
  const segments = path.split(/[/>]/).map((s) => s.trim()).filter(Boolean)
  return segments[segments.length - 1] ?? ''
}
