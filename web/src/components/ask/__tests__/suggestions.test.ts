import { describe, it, expect } from 'vitest'
import i18n from 'i18next'

import { buildSuggestions } from '../suggestions'

const t = i18n.getFixedT('en', 'common')

describe('buildSuggestions (QA #15: suggestions from the documents the reader can see)', () => {
  it('asks about the classes the reader actually has, most common first, then their main file type', () => {
    const q = buildSuggestions({
      classification: [{ value: 'invoice', count: 9 }, { value: 'Contract', count: 4 }, { value: 'report', count: 1 }],
      doc_type: [{ value: 'application/pdf', count: 12 }, { value: 'image/png', count: 2 }],
    }, t)
    expect(q).toEqual([
      'What documents are available?',
      'What is the amount due on the latest invoice?',
      'Summarize the key terms of the latest contract.',
      'Which documents are PDF files?',
    ])
  })

  it('never suggests a class the reader does not have (no "partner program" or "contract" by default)', () => {
    const q = buildSuggestions({
      classification: [{ value: 'other', count: 5 }, { value: 'unknown-label', count: 3 }],
      doc_type: [{ value: 'image/png', count: 2 }],
    }, t)
    expect(q).toEqual([
      'What documents are available?',
      'Which documents are PNG files?',
      'Which documents were added most recently?',
      'Summarize the most recently added document.',
    ])
    expect(q.join(' ')).not.toMatch(/contract|partner/i)
  })

  it('falls back to questions that assume nothing when there are no facets (none yet, or the search failed)', () => {
    expect(buildSuggestions(undefined, t)).toEqual([
      'What documents are available?',
      'Which documents were added most recently?',
      'Summarize the most recently added document.',
    ])
  })

  it('reads the class case-insensitively and skips empty buckets', () => {
    const q = buildSuggestions({ classification: [{ value: '', count: 3 }, { value: 'POLICY', count: 0 }, { value: 'Memo', count: 2 }] }, t)
    expect(q).toContain('What does the latest memo ask for?')
    expect(q.join(' ')).not.toMatch(/policy/i)
  })
})
