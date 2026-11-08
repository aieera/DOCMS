import { describe, expect, it } from 'vitest'

import { pruneSeparators } from '@/lib/menuItems'

const a = (key: string) => ({ kind: 'action' as const, key })
const sep = (key: string) => ({ kind: 'separator' as const, key })
const keys = (items: { key: string }[]) => items.map((i) => i.key)

describe('pruneSeparators', () => {
  it('keeps a separator between two actions', () => {
    expect(keys(pruneSeparators([a('x'), sep('s'), a('y')]))).toEqual(['x', 's', 'y'])
  })

  it('drops a leading separator', () => {
    expect(keys(pruneSeparators([sep('s'), a('x')]))).toEqual(['x'])
  })

  it('drops every trailing separator', () => {
    expect(keys(pruneSeparators([a('x'), sep('s1'), sep('s2')]))).toEqual(['x'])
  })

  it('collapses separators that end up next to each other', () => {
    expect(keys(pruneSeparators([a('x'), sep('s1'), sep('s2'), a('y')]))).toEqual(['x', 's1', 'y'])
  })

  it('leaves nothing for separators alone, and nothing for nothing', () => {
    expect(pruneSeparators([sep('s1'), sep('s2')])).toEqual([])
    expect(pruneSeparators([])).toEqual([])
  })

  it('does not change the list it was given', () => {
    const list = [sep('s'), a('x'), sep('t')]
    pruneSeparators(list)
    expect(keys(list)).toEqual(['s', 'x', 't'])
  })
})
