import { describe, it, expect } from 'vitest'

import { groupConversations } from '../groupConversations'

// Local components (no `Z`): the split is the reader's local calendar day, in any time zone.
const NOW = new Date('2026-10-27T15:00:00')
const c = (id: string, updated_at: string) => ({ id, updated_at })

describe('groupConversations', () => {
  it('splits at local midnight: 00:00:00 today is Today, 23:59:59 the day before is Earlier', () => {
    const { today, earlier } = groupConversations(
      [c('a', '2026-10-27T00:00:00'), c('b', '2026-10-26T23:59:59')],
      NOW,
    )
    expect(today.map((x) => x.id)).toEqual(['a'])
    expect(earlier.map((x) => x.id)).toEqual(['b'])
  })

  it('an empty updated_at (a conversation just adopted) is Today', () => {
    const { today, earlier } = groupConversations([c('new', '')], NOW)
    expect(today.map((x) => x.id)).toEqual(['new'])
    expect(earlier).toEqual([])
  })

  it('an unparsable updated_at is Today as well, like askWhen reading "Just now"', () => {
    expect(groupConversations([c('x', 'not a date')], NOW).today.map((x) => x.id)).toEqual(['x'])
  })

  it('keeps the server order inside each group', () => {
    const list = [
      c('t1', '2026-10-27T09:00:00'),
      c('e1', '2026-10-20T09:00:00'),
      c('t2', '2026-10-27T14:00:00'),
      c('e2', '2026-10-26T09:00:00'),
      c('e0', '2025-01-01T09:00:00'),
    ]
    const { today, earlier } = groupConversations(list, NOW)
    expect(today.map((x) => x.id)).toEqual(['t1', 't2'])
    expect(earlier.map((x) => x.id)).toEqual(['e1', 'e2', 'e0'])
  })

  it('an empty list gives two empty groups', () => {
    expect(groupConversations([], NOW)).toEqual({ today: [], earlier: [] })
  })

  it('keeps the whole item, not just the timestamp', () => {
    const item = { id: 'a', title: 'Q', updated_at: '2026-10-27T10:00:00' }
    expect(groupConversations([item], NOW).today[0]).toBe(item)
  })
})
