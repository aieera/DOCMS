import { describe, expect, it } from 'vitest'

import { parseClausesSearch } from '../clauseSearch'

const UUID = '3f2b8c1e-5d4a-4e7b-9c10-0a1b2c3d4e5f'

describe('parseClausesSearch', () => {
  it('keeps jurisdiction, tag, category, status and a clause id', () => {
    expect(
      parseClausesSearch({
        jurisdiction: 'US-CA',
        tag: 'indemnification',
        category: 'Risk',
        status: 'approved',
        clause: UUID,
      }),
    ).toEqual({
      jurisdiction: 'US-CA',
      tag: 'indemnification',
      category: 'Risk',
      status: 'approved',
      clause: UUID,
    })
  })

  it('returns an empty object when nothing is set, with no undefined keys', () => {
    const parsed = parseClausesSearch({})
    expect(parsed).toEqual({})
    expect(Object.keys(parsed)).toEqual([])
  })

  it('ignores keys it does not own', () => {
    expect(parseClausesSearch({ q: 'indemn', page: 2, tag: 'x' })).toEqual({ tag: 'x' })
  })

  it('cuts strings to 100 characters', () => {
    const parsed = parseClausesSearch({ jurisdiction: 'j'.repeat(150), tag: 't'.repeat(100), category: 'c'.repeat(101) })
    expect(parsed.jurisdiction).toBe('j'.repeat(100))
    expect(parsed.tag).toBe('t'.repeat(100))
    expect(parsed.category).toBe('c'.repeat(100))
  })

  it('never cuts a surrogate pair in half (a lone surrogate throws in encodeURIComponent)', () => {
    const parsed = parseClausesSearch({ tag: `${'a'.repeat(99)}😀tail` })
    expect(parsed.tag).toBe(`${'a'.repeat(99)}😀`)
    expect(() => encodeURIComponent(parsed.tag ?? '')).not.toThrow()
  })

  it('trims surrounding spaces and drops a value that is only spaces', () => {
    expect(parseClausesSearch({ tag: '  mutual ', jurisdiction: ' US-CA', category: 'Risk\t' })).toEqual({
      tag: 'mutual',
      jurisdiction: 'US-CA',
      category: 'Risk',
    })
    expect(parseClausesSearch({ tag: ' ', jurisdiction: '   ', category: '\t\n' })).toEqual({})
  })

  it('reads a number as its text, because the router parses ?tag=2024 as 2024', () => {
    expect(parseClausesSearch({ tag: 2024 })).toEqual({ tag: '2024' })
    expect(parseClausesSearch({ category: 7, jurisdiction: 0 })).toEqual({ category: '7', jurisdiction: '0' })
  })

  it('drops empty strings, arrays, objects, booleans, null and non-finite numbers', () => {
    const bad = ['', [], ['a'], {}, { a: 1 }, true, false, null, undefined, Number.NaN, Number.POSITIVE_INFINITY]
    for (const value of bad) {
      expect(parseClausesSearch({ jurisdiction: value, tag: value, category: value })).toEqual({})
    }
  })

  it('keeps status approved and draft and drops everything else', () => {
    expect(parseClausesSearch({ status: 'approved' })).toEqual({ status: 'approved' })
    expect(parseClausesSearch({ status: 'draft' })).toEqual({ status: 'draft' })
    for (const status of ['in_review', 'Approved', 'all', '', 1, true, ['approved'], null]) {
      expect(parseClausesSearch({ status })).toEqual({})
    }
  })

  it('keeps clause only when it is a UUID, in lower case (ids are compared as stored)', () => {
    expect(parseClausesSearch({ clause: UUID.toUpperCase() })).toEqual({ clause: UUID })
    for (const clause of ['abc', '', 42, `${UUID}x`, ` ${UUID}`, '../admin', ['x'], {}]) {
      expect(parseClausesSearch({ clause })).toEqual({})
    }
  })

  it('does not mutate its input', () => {
    const input = Object.freeze({ tag: 2024, status: 'draft' })
    expect(() => parseClausesSearch(input)).not.toThrow()
  })
})
