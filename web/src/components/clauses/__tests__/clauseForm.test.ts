import { describe, expect, it } from 'vitest'

import type { Clause } from '@/api/clauses'
import { changesOf, createInput, EMPTY_FORM, formOf, parseTags, sameTags, type ClauseFormValues } from '../clauseForm'

function clauseOf(over: Partial<Clause> = {}): Clause {
  return {
    id: 'c-1',
    name: 'Indemnity',
    body_text: 'Each party shall indemnify the other.',
    jurisdiction: 'US-CA',
    tags: ['indemnity', 'mutual'],
    version: 3,
    approved_at: null,
    created_by: 'u-1',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    ...over,
  }
}

const formWith = (clause: Clause, over: Partial<ClauseFormValues> = {}): ClauseFormValues => ({ ...formOf(clause), ...over })

describe('parseTags', () => {
  it('splits on commas, trims each tag and drops the empty ones', () => {
    expect(parseTags('  renewal ,  term,, ,  ')).toEqual(['renewal', 'term'])
  })

  it('splits on the Arabic comma too', () => {
    expect(parseTags('تعويض،متبادل، مورّد')).toEqual(['تعويض', 'متبادل', 'مورّد'])
  })

  it('is empty for no text or only separators and spaces', () => {
    expect(parseTags('')).toEqual([])
    expect(parseTags(' , ،  ')).toEqual([])
  })

  it('keeps a tag whole when it holds spaces inside', () => {
    expect(parseTags('data protection, EU')).toEqual(['data protection', 'EU'])
  })
})

describe('sameTags', () => {
  it('ignores order', () => {
    expect(sameTags(['a', 'b'], ['b', 'a'])).toBe(true)
  })

  it('tells different tags and different counts apart', () => {
    expect(sameTags(['a', 'b'], ['a', 'c'])).toBe(false)
    expect(sameTags(['a'], ['a', 'a'])).toBe(false)
    expect(sameTags([], ['a'])).toBe(false)
  })

  it('does not reorder its arguments', () => {
    const a = ['b', 'a']
    sameTags(a, ['a', 'b'])
    expect(a).toEqual(['b', 'a'])
  })
})

describe('formOf', () => {
  it('fills the boxes from the clause, tags as one line', () => {
    expect(formOf(clauseOf())).toEqual({
      name: 'Indemnity',
      body: 'Each party shall indemnify the other.',
      jurisdiction: 'US-CA',
      tags: 'indemnity, mutual',
    })
  })

  it('reads a null jurisdiction or tags (a nil Go slice marshals to null) as empty', () => {
    const form = formOf(clauseOf({ jurisdiction: null as unknown as string, tags: null as unknown as string[] }))
    expect(form.jurisdiction).toBe('')
    expect(form.tags).toBe('')
  })
})

describe('createInput', () => {
  it('sends name and body as typed and trims the jurisdiction and every tag', () => {
    expect(
      createInput({ name: ' Term ', body: ' Runs one year. ', jurisdiction: '  EU  ', tags: ' renewal , term,, ' }),
    ).toEqual({ name: ' Term ', body_text: ' Runs one year. ', jurisdiction: 'EU', tags: ['renewal', 'term'] })
  })

  it('sends an empty jurisdiction and no tags for the empty form, and for spaces', () => {
    expect(createInput({ ...EMPTY_FORM, name: 'n', body: 'b' })).toEqual({
      name: 'n',
      body_text: 'b',
      jurisdiction: '',
      tags: [],
    })
    expect(createInput({ ...EMPTY_FORM, jurisdiction: '   ', tags: '  ' })).toMatchObject({ jurisdiction: '', tags: [] })
  })
})

describe('changesOf', () => {
  it('is empty for the form as it was filled', () => {
    const clause = clauseOf()
    expect(changesOf(formOf(clause), clause)).toEqual({})
  })

  it('names only the fields that differ', () => {
    const clause = clauseOf()
    expect(changesOf(formWith(clause, { body: 'New wording.' }), clause)).toEqual({ body_text: 'New wording.' })
    expect(changesOf(formWith(clause, { name: 'Indemnity v2' }), clause)).toEqual({ name: 'Indemnity v2' })
  })

  it('sends the body as typed: any byte difference is a change (it clears approval on the service)', () => {
    const clause = clauseOf()
    expect(changesOf(formWith(clause, { body: `${clause.body_text} ` }), clause)).toEqual({
      body_text: `${clause.body_text} `,
    })
  })

  it('trims the jurisdiction and every tag it sends', () => {
    const clause = clauseOf()
    expect(changesOf(formWith(clause, { jurisdiction: '  EU  ', tags: ' renewal , term,, ' }), clause)).toEqual({
      jurisdiction: 'EU',
      tags: ['renewal', 'term'],
    })
  })

  it('can clear the jurisdiction and the tags', () => {
    const clause = clauseOf()
    expect(changesOf(formWith(clause, { jurisdiction: '', tags: '' }), clause)).toEqual({ jurisdiction: '', tags: [] })
  })

  it('does not call padding around the stored jurisdiction, or a tag reorder, a change', () => {
    const clause = clauseOf()
    expect(changesOf(formWith(clause, { jurisdiction: ' US-CA  ' }), clause)).toEqual({})
    expect(changesOf(formWith(clause, { tags: 'mutual, indemnity' }), clause)).toEqual({})
  })

  describe('for a row saved before trimming', () => {
    const legacy = () => clauseOf({ jurisdiction: ' US ', tags: ['a ', 'b'] })

    it('is no change until the user edits the box', () => {
      expect(changesOf(formOf(legacy()), legacy())).toEqual({})
    })

    it('sends the tidied value once the user does edit it', () => {
      const clause = legacy()
      expect(changesOf(formWith(clause, { jurisdiction: 'US' }), clause)).toEqual({ jurisdiction: 'US' })
      expect(changesOf(formWith(clause, { tags: 'a, b' }), clause)).toEqual({ tags: ['a', 'b'] })
    })
  })

  it('reads a null stored jurisdiction or tags as empty', () => {
    const clause = clauseOf({ jurisdiction: null as unknown as string, tags: null as unknown as string[] })
    expect(changesOf(formOf(clause), clause)).toEqual({})
    expect(changesOf(formWith(clause, { jurisdiction: 'EU', tags: 'a' }), clause)).toEqual({
      jurisdiction: 'EU',
      tags: ['a'],
    })
  })
})

describe('parseTags: repeats', () => {
  it('keeps the first of a repeated tag: the detail keys its chips by tag', () => {
    expect(parseTags('a, b, a، b')).toEqual(['a', 'b'])
  })
})
