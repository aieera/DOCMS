// Shared by the ClauseDetail and ClauseUsage tests (not a test itself: vitest only runs *.test.*).
import type { Clause, ClauseMatchedDocument, ClauseVariation, ClauseVariations } from '@/api/clauses'

export function makeClause(over: Partial<Clause> = {}): Clause {
  return {
    id: 'c-1',
    name: 'Mutual NDA',
    body_text: 'Each party shall keep the other party’s information confidential.',
    jurisdiction: 'US-CA',
    tags: ['nda', 'mutual'],
    version: 3,
    approved_at: null,
    approved_by: null,
    created_by: 'u-1',
    created_at: '2026-09-01T12:00:00Z',
    updated_at: '2026-10-27T12:00:00Z',
    ...over,
  }
}

export const APPROVED_AT = '2026-10-28T12:00:00Z'

export function makeDoc(i: number, over: Partial<ClauseMatchedDocument> = {}): ClauseMatchedDocument {
  return { id: `d-${i}`, title: `Contract ${i}.pdf`, workspace_id: `ws-${i}`, ...over }
}

export function makeGroup(over: Partial<ClauseVariation> = {}): ClauseVariation {
  return {
    normalized_hash: 'h-1',
    occurrences: 2,
    sample_text: 'Each party shall keep information confidential.',
    min_similarity: 0.91,
    max_similarity: 1,
    document_ids: ['d-1'],
    ...over,
  }
}

/** The service's answer for a clause used in `docs` documents; pass `groups` for the variation rows. */
export function makeVariations(docs = 2, groups: ClauseVariation[] = []): ClauseVariations {
  return {
    variations: groups,
    total_documents: docs,
    documents: Array.from({ length: docs }, (_, i) => makeDoc(i + 1)),
  }
}

/** Strips the bidi isolates `isolate()` puts around names and dates. */
export const plain = (s: string | null | undefined) => (s ?? '').replace(/[\u2066-\u2069]/g, '')
