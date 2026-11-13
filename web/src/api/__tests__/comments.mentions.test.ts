// The comment composer shows "@Alice", never the wire token "@[Alice](uuid)". The wire format is
// the backend's contract (mentionRE in services/document and services/task); these helpers are the
// translation between what the person edits and what is posted.
import { describe, it, expect } from 'vitest'

import {
  displayToWire,
  insertMention,
  mentionToken,
  mentionsIn,
  wireToDisplay,
} from '@/api/comments'

const ALICE = '01a1b786-fcb2-7519-b647-2f11abbfa78e'
const BOB = '9d3a1c52-0b7e-4c1d-9a55-1f2e3d4c5b6a'
const AT_END = /@([\p{L}\p{M}\p{N}._-]*)$/u

describe('wireToDisplay', () => {
  it('shows a mention as @name, without the id', () => {
    expect(wireToDisplay(`${mentionToken('shuha', ALICE)} please check the quote`)).toBe('@shuha please check the quote')
  })

  it('leaves text with no mention exactly as it is', () => {
    expect(wireToDisplay('plain text, an @ alone, and [brackets](not-a-uuid)')).toBe(
      'plain text, an @ alone, and [brackets](not-a-uuid)',
    )
  })

  it('handles several mentions, names with spaces, and Arabic names', () => {
    const wire = `${mentionToken('Alice Smith', ALICE)} and ${mentionToken('أحمد', BOB)}`
    expect(wireToDisplay(wire)).toBe('@Alice Smith and @أحمد')
  })
})

describe('mentionsIn', () => {
  it('maps each mentioned name to its user id', () => {
    const wire = `${mentionToken('Alice', ALICE)} ${mentionToken('Bob', BOB)}`
    expect(mentionsIn(wire)).toEqual(
      new Map([
        ['Alice', ALICE],
        ['Bob', BOB],
      ]),
    )
  })

  it('is empty when there is no mention', () => {
    expect(mentionsIn('nothing here').size).toBe(0)
  })
})

describe('displayToWire', () => {
  const mentions = new Map([
    ['Alice', ALICE],
    ['Bob', BOB],
  ])

  it('turns a known @name back into the wire token', () => {
    expect(displayToWire('Hey @Alice, look', mentions)).toBe(`Hey ${mentionToken('Alice', ALICE)}, look`)
  })

  it('round-trips with wireToDisplay', () => {
    const wire = `Hi ${mentionToken('Alice', ALICE)} and ${mentionToken('Bob', BOB)} ok`
    expect(displayToWire(wireToDisplay(wire), mentionsIn(wire))).toBe(wire)
  })

  it('leaves an @name nobody was picked for as plain text', () => {
    expect(displayToWire('Hey @Carol', mentions)).toBe('Hey @Carol')
  })

  it('drops the mention when its name is edited, so no one is notified under a half-typed name', () => {
    expect(displayToWire('Hey @Alic', mentions)).toBe('Hey @Alic')
  })

  it('does not match a name that is only the start of a longer word', () => {
    const m = new Map([['Al', ALICE]])
    expect(displayToWire('@Alice', m)).toBe('@Alice')
    expect(displayToWire('@Al hi', m)).toBe(`${mentionToken('Al', ALICE)} hi`)
  })

  it('prefers the longest name when one is a prefix of another', () => {
    const m = new Map([
      ['Al', ALICE],
      ['Al Smith', BOB],
    ])
    expect(displayToWire('@Al Smith', m)).toBe(mentionToken('Al Smith', BOB))
  })

  it('keeps a mention followed straight by punctuation', () => {
    expect(displayToWire('thanks @Alice.', mentions)).toBe(`thanks ${mentionToken('Alice', ALICE)}.`)
  })

  it('is a no-op with no mentions', () => {
    expect(displayToWire('a @b c', new Map())).toBe('a @b c')
  })
})

describe('insertMention', () => {
  const user = { id: ALICE, name: 'Alice', email: 'alice@example.com' }

  it('replaces the @query before the caret with the person, and keeps the wire format', () => {
    const wire = insertMention('Hey @al', 'Hey @al'.length, AT_END, user)
    expect(wire).toBe(`Hey ${mentionToken('Alice', ALICE)} `)
    expect(wireToDisplay(wire)).toBe('Hey @Alice ')
  })

  it('keeps the text after the caret', () => {
    const wire = insertMention('Hey @al later', 'Hey @al'.length, AT_END, user)
    expect(wireToDisplay(wire)).toBe('Hey @Alice  later')
    expect(mentionsIn(wire).get('Alice')).toBe(ALICE)
  })

  it('keeps the mentions already in the text', () => {
    const first = insertMention('@bo', 3, AT_END, { id: BOB, name: 'Bob', email: 'bob@example.com' })
    const wire = insertMention(`${first}and @al`, `${wireToDisplay(first)}and @al`.length, AT_END, user)
    expect(mentionsIn(wire)).toEqual(
      new Map([
        ['Bob', BOB],
        ['Alice', ALICE],
      ]),
    )
    expect(wireToDisplay(wire)).toBe('@Bob and @Alice ')
  })

  it('does not let a "$" in a display name act as a replacement pattern', () => {
    const wire = insertMention('@x', 2, AT_END, { id: ALICE, name: "A$&B", email: 'a@example.com' })
    expect(wireToDisplay(wire)).toBe('@A$&B ')
  })

  it('labels a second person who shares a name by their email, so each @name maps to one person', () => {
    const first = insertMention('@al', 3, AT_END, user)
    const second = insertMention(
      `${first}and @al`,
      `${wireToDisplay(first)}and @al`.length,
      AT_END,
      { id: BOB, name: 'Alice', email: 'bob@example.com' },
    )
    expect(mentionsIn(second)).toEqual(
      new Map([
        ['Alice', ALICE],
        ['bob@example.com', BOB],
      ]),
    )
    expect(wireToDisplay(second)).toBe('@Alice and @bob@example.com ')
  })
})
