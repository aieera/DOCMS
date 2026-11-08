// The clause form's pure logic, apart from the dialogs that show it: what the boxes hold, how they
// become a create request, and which of them an edit actually changes.
import type { Clause, CreateClauseInput, PatchClauseInput } from '@/api/clauses'

/** What the four boxes hold, as typed. Tags are one comma-separated line. */
export type ClauseFormValues = { name: string; body: string; jurisdiction: string; tags: string }

export const EMPTY_FORM: ClauseFormValues = { name: '', body: '', jurisdiction: '', tags: '' }

/**
 * Tags are typed as one line. The Arabic comma (U+060C) splits as well: the Arabic placeholder is
 * written with it, so a reader who follows the example must get separate tags. Each tag is trimmed,
 * and empty ones and repeats are dropped.
 */
export const parseTags = (text: string): string[] => [
  ...new Set(
    text
      .split(/[,،]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]

/** Same tags in any order. */
export function sameTags(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

// The service sends `[]` and `""` for nothing, but a nil Go slice marshals to null, so read both defensively.
const storedJurisdiction = (clause: Clause): string => clause.jurisdiction ?? ''
const storedTags = (clause: Clause): string[] => clause.tags ?? []

/** The boxes of an edit, filled from the clause. */
export function formOf(clause: Clause): ClauseFormValues {
  return {
    name: clause.name,
    body: clause.body_text,
    jurisdiction: storedJurisdiction(clause),
    tags: storedTags(clause).join(', '),
  }
}

/**
 * The create request. The service does not trim, and the library's URL filter does, so a padded
 * jurisdiction or tag would be saved but could never be reached by a filter link: both are trimmed
 * here, before they are stored. Name and body go as typed.
 */
export function createInput(f: ClauseFormValues): CreateClauseInput {
  return { name: f.name, body_text: f.body, jurisdiction: f.jurisdiction.trim(), tags: parseTags(f.tags) }
}

/**
 * Only what the user changed, with jurisdiction and tags trimmed. A field is "changed" when its box
 * was edited AND the value that would be saved differs from the stored one: so a row saved before
 * trimming (" US ") is not "changed" just by opening it, and retyping a trailing space is not a
 * change either. An empty result means there is nothing to save.
 */
export function changesOf(f: ClauseFormValues, clause: Clause): PatchClauseInput {
  const jurisdiction = f.jurisdiction.trim()
  const tags = parseTags(f.tags)
  return {
    ...(f.name !== clause.name && { name: f.name }),
    ...(f.body !== clause.body_text && { body_text: f.body }),
    ...(f.jurisdiction !== storedJurisdiction(clause) && jurisdiction !== storedJurisdiction(clause) && { jurisdiction }),
    ...(f.tags !== storedTags(clause).join(', ') && !sameTags(tags, storedTags(clause)) && { tags }),
  }
}
