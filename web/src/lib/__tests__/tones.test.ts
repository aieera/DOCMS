import { describe, it, expect } from 'vitest'
import { toneVar } from '../tones'

describe('toneVar', () => {
  it('maps the muted tone to the muted-foreground token', () => {
    expect(toneVar('muted')).toBe('var(--muted-foreground)')
  })

  it('maps every other tone to the token of the same name', () => {
    expect(toneVar('chart-2')).toBe('var(--chart-2)')
    expect(toneVar('destructive')).toBe('var(--destructive)')
    expect(toneVar('foreground')).toBe('var(--foreground)')
  })
})
