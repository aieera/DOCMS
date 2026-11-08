import { describe, it, expect } from 'vitest'

import { isSharedWorkspace, workspaceSharedCount, workspaceShares } from '../workspaceAccess'

// The gateway serialises proto int64 as JSON strings, so every count below is
// tried as "3" as well as 3: the bug class is `"3" + "1" === "31"`.
describe('workspaceSharedCount', () => {
  it('prefers the explicit count, including a string', () => {
    expect(workspaceSharedCount({ shared_with_count: '3', member_count: '1' })).toBe(3)
    expect(workspaceSharedCount({ shared_with_count: 3, member_count: 1 })).toBe(3)
  })

  it('trusts an explicit zero over the member count (a grant-only workspace)', () => {
    expect(workspaceSharedCount({ shared_with_count: 0, member_count: 4 })).toBe(0)
    expect(workspaceSharedCount({ shared_with_count: '0', member_count: '4' })).toBe(0)
  })

  it('falls back to the members minus the creator', () => {
    expect(workspaceSharedCount({ member_count: '5' })).toBe(4)
    expect(workspaceSharedCount({ member_count: 5 })).toBe(4)
    expect(workspaceSharedCount({ member_count: 1 })).toBe(0)
  })

  it('treats a missing member count as the creator alone and never goes negative', () => {
    expect(workspaceSharedCount({})).toBe(0)
    expect(workspaceSharedCount({ member_count: 0 })).toBe(0)
  })

  it('ignores a non-numeric explicit count', () => {
    expect(workspaceSharedCount({ shared_with_count: 'x', member_count: '3' })).toBe(2)
  })
})

describe('isSharedWorkspace', () => {
  it('is true only when someone other than the creator has access', () => {
    expect(isSharedWorkspace({ shared_with_count: 0, member_count: 1 })).toBe(false)
    expect(isSharedWorkspace({})).toBe(false)
    expect(isSharedWorkspace({ shared_with_count: '1', member_count: '1' })).toBe(true)
    expect(isSharedWorkspace({ member_count: '2' })).toBe(true)
  })
})

describe('workspaceShares', () => {
  it('sums string document counts numerically ("3" + "1" is 4, not "31")', () => {
    const m = workspaceShares([
      { id: 'a', document_count: '3' },
      { id: 'b', document_count: '1' },
    ] as never)
    expect([m.get('a'), m.get('b')]).toEqual([75, 25])
  })

  it('rounds to a whole percent', () => {
    const m = workspaceShares([
      { id: 'a', document_count: 1 },
      { id: 'b', document_count: 2 },
    ] as never)
    expect([m.get('a'), m.get('b')]).toEqual([33, 67])
  })

  it('is 0 for every workspace when the library is empty', () => {
    expect(workspaceShares([{ id: 'a', document_count: 0 }] as never).get('a')).toBe(0)
    expect(workspaceShares([{ id: 'a', document_count: '0' }] as never).get('a')).toBe(0)
    expect(workspaceShares([]).size).toBe(0)
  })

  it('counts a missing or non-numeric document_count as zero', () => {
    const m = workspaceShares([
      { id: 'a', document_count: 'x' },
      { id: 'b' },
      { id: 'c', document_count: '4' },
    ] as never)
    expect([m.get('a'), m.get('b'), m.get('c')]).toEqual([0, 0, 100])
  })
})
