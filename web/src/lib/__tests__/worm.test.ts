import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { wormDay, wormLockedUntil } from '../worm'

describe('wormLockedUntil', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is the date while it is in the future, the server\'s rule', () => {
    expect(wormLockedUntil('2026-11-08T00:00:00Z')).toBe('2026-11-08T00:00:00Z')
  })

  it.each([
    ['a date gone by', '2026-11-07T11:59:59Z'],
    ['never locked', null],
    ['absent', undefined],
    ['empty', ''],
    ['not a date', 'soon'],
  ])('is null for %s', (_, value) => {
    expect(wormLockedUntil(value)).toBeNull()
  })
})

describe('wormDay', () => {
  it('is the UTC day the lock ends, as the lock dialog chose it', () => {
    expect(wormDay('2026-11-08T00:00:00Z')).toBe('Nov 8, 2026')
  })
})
