// streamQA's failure modes (SP5 Task 1): a refused request throws a QAStreamError that carries the
// HTTP status and a usable Retry-After, and a stream that goes quiet is closed with `kind: 'stalled'`.
// The Ask page turns these into one inline message (lib/askErrors); nothing here raises a toast.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { QAStreamError, getAskHistory, streamQA, type QAStreamEvent } from '@/api/doc-qa'
import { api } from '@/api/client'

const ask = (onEvent: (e: QAStreamEvent) => void = () => {}) =>
  streamQA({ question: 'what renews?', scope: 'global', onEvent })

function refuse(status: number, retryAfter?: string) {
  const headers = retryAfter === undefined ? undefined : { 'Retry-After': retryAfter }
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status, headers })))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('streamQA: a refused request', () => {
  it('rejects with a QAStreamError carrying the status and a plain-seconds Retry-After', async () => {
    refuse(429, '12')
    const err = await ask().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(QAStreamError)
    expect(err).toBeInstanceOf(Error)
    expect(err).toMatchObject({
      name: 'QAStreamError', message: 'qa stream failed: 429', status: 429, retryAfterSeconds: 12,
    })
  })

  it.each([
    ['zero', '0'],
    ['negative', '-3'],
    ['fractional', '1.5'],
    ['an HTTP date', 'Wed, 21 Oct 2026 07:28:00 GMT'],
    ['empty', ''],
    ['a unit', '12s'],
  ])('ignores a Retry-After that is %s', async (_name, value) => {
    refuse(429, value)
    const err = await ask().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(QAStreamError)
    expect((err as QAStreamError).status).toBe(429)
    expect((err as QAStreamError).retryAfterSeconds).toBeUndefined()
  })

  it('has no retryAfterSeconds without a Retry-After header', async () => {
    refuse(429)
    const err = await ask().catch((e: unknown) => e)
    expect((err as QAStreamError).retryAfterSeconds).toBeUndefined()
  })

  it('caps a very long Retry-After at an hour', async () => {
    refuse(429, '999999')
    const err = await ask().catch((e: unknown) => e)
    expect((err as QAStreamError).retryAfterSeconds).toBe(3600)
  })

  it.each([401, 402, 403, 500, 503])('keeps the status %i and the message the document chat prints', async (status) => {
    refuse(status)
    const err = await ask().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(QAStreamError)
    expect(err).toMatchObject({ status, message: `qa stream failed: ${status}` })
    expect((err as QAStreamError).kind).toBeUndefined()
  })

  it('rejects an OK response that has no body the same way', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, body: null, headers: new Headers() })))
    await expect(ask()).rejects.toMatchObject({ name: 'QAStreamError', status: 200 })
  })
})

describe('QAStreamError', () => {
  it('is an Error with a status, optional retryAfterSeconds and kind', () => {
    const plain = new QAStreamError('x', 500)
    expect(plain).toMatchObject({ name: 'QAStreamError', message: 'x', status: 500 })
    expect(plain.retryAfterSeconds).toBeUndefined()
    expect(plain.kind).toBeUndefined()
    const full = new QAStreamError('y', 429, { retryAfterSeconds: 7 })
    expect(full.retryAfterSeconds).toBe(7)
    expect(new QAStreamError('z', 0, { kind: 'stalled' }).kind).toBe('stalled')
  })
})

describe('streamQA: delivery (regression)', () => {
  it('delivers every event of a two-frame SSE body to onEvent, in order', async () => {
    const frames = [
      `data: ${JSON.stringify({ type: 'conversation', conversation_id: 'c1' })}\n\n`,
      `data: ${JSON.stringify({ type: 'chunk', text: 'Hello' })}\n\n`,
    ].join('')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(frames, { status: 200 })))
    const seen: QAStreamEvent[] = []
    await ask((e) => seen.push(e))
    expect(seen).toEqual([
      { type: 'conversation', conversation_id: 'c1' },
      { type: 'chunk', text: 'Hello' },
    ])
  })

  it('skips a malformed frame and still delivers the rest', async () => {
    const frames = `data: {not json\n\ndata: ${JSON.stringify({ type: 'chunk', text: 'ok' })}\n\n`
    vi.stubGlobal('fetch', vi.fn(async () => new Response(frames, { status: 200 })))
    const seen: QAStreamEvent[] = []
    await ask((e) => seen.push(e))
    expect(seen).toEqual([{ type: 'chunk', text: 'ok' }])
  })
})

describe('streamQA: keep-alives (QA 2026-11-07)', () => {
  const body = (...frames: string[]) => vi.stubGlobal('fetch', vi.fn(async () => new Response(
    new ReadableStream({
      start(c) {
        for (const f of frames) c.enqueue(new TextEncoder().encode(f))
        c.close()
      },
    }),
    { status: 200 },
  )))

  it('delivers a status event and passes over the keep-alive comments', async () => {
    body(
      'data: {"type":"status","stage":"preparing"}\n\n',
      ': keep-alive\n\n',
      ': keep-alive\n\n',
      'data: {"type":"chunk","text":"hi"}\n\n',
    )
    const seen: QAStreamEvent[] = []
    await ask((e) => seen.push(e))
    expect(seen).toEqual([
      { type: 'status', stage: 'preparing' },
      { type: 'chunk', text: 'hi' },
    ])
  })
})

describe('streamQA: idle watchdog', () => {
  beforeEach(() => { vi.useFakeTimers() })

  it('closes a stream that never delivers: a stalled QAStreamError, the reader cancelled', async () => {
    const cancel = vi.fn(() => Promise.resolve())
    const reader = { read: vi.fn(() => new Promise<never>(() => {})), cancel }
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, body: { getReader: () => reader }, headers: new Headers() })))
    const outcome = ask().catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(89_000)
    expect(cancel).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_000)
    const err = await outcome
    expect(err).toBeInstanceOf(QAStreamError)
    expect(err).toMatchObject({
      name: 'QAStreamError', status: 0, kind: 'stalled',
      message: 'The answer stream went quiet for 90s and was closed. Try asking again.',
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})

describe('getAskHistory: suppressErrorToast', () => {
  it('forwards the option next to the params, and sends the same request without it', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { conversations: [] } })
    try {
      await getAskHistory({ conversationId: 'c1' }, { suppressErrorToast: true })
      expect(get).toHaveBeenLastCalledWith('/intelligence/qa/history', {
        params: { scope: undefined, workspace_id: undefined, conversation_id: 'c1' },
        suppressErrorToast: true,
      })
      await getAskHistory()
      expect(get).toHaveBeenLastCalledWith('/intelligence/qa/history', {
        params: { scope: undefined, workspace_id: undefined, conversation_id: undefined },
      })
    } finally {
      get.mockRestore()
    }
  })
})
