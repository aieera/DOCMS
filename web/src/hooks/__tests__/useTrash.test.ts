// nextTokenUnlessRepeated — the repeat-cursor guard of every trash list.
//
// A server that echoes its own token (or answers with an empty one) must not turn
// "Load more" into an unbounded fetch loop. Both the member's list (useMyTrash) and
// the admin's tenant-wide list page with this one function.
import { describe, expect, it } from 'vitest'

import { nextTokenUnlessRepeated } from '@/hooks/useTrash'

const page = (next_page_token?: string) => ({ items: [], next_page_token })

describe('nextTokenUnlessRepeated', () => {
  it('returns the next token when there is a new one', () => {
    expect(nextTokenUnlessRepeated(page('tok-2'), [], '')).toBe('tok-2')
    expect(nextTokenUnlessRepeated(page('tok-3'), [], 'tok-2')).toBe('tok-3')
  })

  it('stops when the server repeats the cursor it was just asked with', () => {
    expect(nextTokenUnlessRepeated(page('tok-2'), [], 'tok-2')).toBeUndefined()
  })

  it('stops on an empty or missing token', () => {
    expect(nextTokenUnlessRepeated(page(''), [], 'tok-1')).toBeUndefined()
    expect(nextTokenUnlessRepeated(page(undefined), [], '')).toBeUndefined()
  })
})
