import { describe, expect, it } from 'vitest'

import { QAStreamError } from '@/api/doc-qa'
import { classifyAskError } from '@/lib/askErrors'

// A failed question maps to one inline message kind (SP5 Task 1). `generation` is never returned:
// the page assigns it itself for an SSE `error` event, which is not a thrown error.
describe('classifyAskError', () => {
  it('maps a 429 with a wait to rate_limited carrying the seconds', () => {
    expect(classifyAskError(new QAStreamError('x', 429, { retryAfterSeconds: 7 }))).toStrictEqual({
      kind: 'rate_limited', waitSeconds: 7,
    })
  })

  it('maps a 429 without a wait to rate_limited with no waitSeconds key', () => {
    expect(classifyAskError(new QAStreamError('x', 429))).toStrictEqual({ kind: 'rate_limited' })
  })

  it.each([
    [401, 'session'],
    [402, 'license'],
    [403, 'forbidden'],
    [500, 'server'],
    [502, 'server'],
    [503, 'server'],
    [400, 'generic'],
    [404, 'generic'],
  ] as const)('maps status %i to %s', (status, kind) => {
    expect(classifyAskError(new QAStreamError('x', status))).toStrictEqual({ kind })
  })

  it('maps a stalled stream to stalled, whatever its status', () => {
    expect(classifyAskError(new QAStreamError('quiet', 0, { kind: 'stalled' }))).toStrictEqual({ kind: 'stalled' })
  })

  it('maps a failed fetch (a TypeError) to network', () => {
    expect(classifyAskError(new TypeError('Failed to fetch'))).toStrictEqual({ kind: 'network' })
  })

  it('reads a stream error by its numeric status, not by its class (the page tests mock the module)', () => {
    const err = Object.assign(new Error('x'), { status: 403 })
    expect(classifyAskError(err)).toStrictEqual({ kind: 'forbidden' })
    const wait = Object.assign(new Error('x'), { status: 429, retryAfterSeconds: 9 })
    expect(classifyAskError(wait)).toStrictEqual({ kind: 'rate_limited', waitSeconds: 9 })
  })

  it.each([
    ['a plain Error', new Error('x')],
    ['a string', 'text'],
    ['undefined', undefined],
    ['null', null],
    ['an Error with a non-numeric status', Object.assign(new Error('x'), { status: '500' })],
    ['a non-Error object with a status', { status: 500 }],
  ])('maps %s to generic', (_name, value) => {
    expect(classifyAskError(value)).toStrictEqual({ kind: 'generic' })
  })

  it('never returns generation', () => {
    const inputs = [new QAStreamError('x', 500), new Error('x'), 'boom', undefined, new TypeError('x')]
    for (const e of inputs) expect(classifyAskError(e).kind).not.toBe('generation')
  })
})
