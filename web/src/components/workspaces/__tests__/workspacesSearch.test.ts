import { describe, expect, it } from 'vitest'

import { parseWorkspacesSearch, withWorkspacesSearch } from '@/components/workspaces/workspacesSearch'

// QA #19: the Workspaces page's filters live in the URL (?scope=&q=&sort=&view=), so a filtered
// view can be bookmarked, shared and reached with Back.
describe('parseWorkspacesSearch', () => {
  it('keeps every known value', () => {
    expect(parseWorkspacesSearch({ scope: 'shared', q: 'contracts', sort: 'name', view: 'list' })).toEqual({
      scope: 'shared',
      q: 'contracts',
      sort: 'name',
      view: 'list',
    })
    expect(parseWorkspacesSearch({ scope: 'private', sort: 'docs', view: 'grid' })).toMatchObject({ scope: 'private', sort: 'docs', view: 'grid' })
  })

  it('drops what it does not know, as explicit undefined (the router merges raw keys back otherwise)', () => {
    const parsed = parseWorkspacesSearch({ scope: 'everyone', q: { a: 1 }, sort: 'size', view: 'table' })
    expect(parsed).toEqual({ scope: undefined, q: undefined, sort: undefined, view: undefined })
    expect(Object.keys(parsed).sort()).toEqual(['q', 'scope', 'sort', 'view'])
  })

  it('leaves the defaults out: All, and an empty query', () => {
    expect(parseWorkspacesSearch({ scope: 'all', q: '' })).toEqual({ scope: undefined, q: undefined, sort: undefined, view: undefined })
  })

  it('reads a number-like query as the text it is', () => {
    expect(parseWorkspacesSearch({ q: 2026 }).q).toBe('2026')
  })
})

describe('withWorkspacesSearch', () => {
  it('lays a change over the current search and drops the defaults', () => {
    expect(withWorkspacesSearch({ scope: 'shared', q: 'nda' }, { scope: 'all' })).toEqual({ q: 'nda' })
    expect(withWorkspacesSearch({ q: 'nda' }, { q: '' })).toEqual({})
    expect(withWorkspacesSearch({}, { sort: 'name', view: 'list' })).toEqual({ sort: 'name', view: 'list' })
  })

  it('keeps keys of other owners as they are', () => {
    expect(withWorkspacesSearch({ other: '1' } as never, { q: 'x' })).toEqual({ other: '1', q: 'x' })
  })
})
