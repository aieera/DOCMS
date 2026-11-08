import { describe, it, expect } from 'vitest'
import { isolate, isolateCount, isolateLtr } from '../bidi'

describe('isolate', () => {
  it('wraps a value in FSI ... PDI', () => {
    expect(isolate('Acme')).toBe('\u2068Acme\u2069')
  })

  it('leaves the empty string empty', () => {
    expect(isolate('')).toBe('')
  })
})

// "50+" in an RTL sentence: the digits stay LTR but a trailing "+" is a neutral
// that takes the sentence's direction and lands in front of them ("+50"). The count and its "+"
// travel as one LTR unit.
describe('isolateCount', () => {
  it('wraps a count and its "+" in an LRI ... PDI isolate when there are more', () => {
    expect(isolateCount('50', true)).toBe('\u206650+\u2069')
    expect(isolateCount('1,200', true)).toBe('\u20661,200+\u2069')
  })

  it('leaves a count that is the whole story exactly as it was formatted', () => {
    expect(isolateCount('50', false)).toBe('50')
    expect(isolateCount('1,200', false)).toBe('1,200')
  })
})

describe('isolateLtr', () => {
  it('wraps a value in LRI ... PDI so a leading sign stays in front of its digits', () => {
    expect(isolateLtr('+3')).toBe('\u2066+3\u2069')
  })

  it('leaves the empty string empty', () => {
    expect(isolateLtr('')).toBe('')
  })
})
