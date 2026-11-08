// QA 2026-11-07: "Comparing incompatible files shows a raw 'status code 422'". Dozens of screens fall
// back to `error.message`, and for a response whose body has no reason axios leaves its own
// "Request failed with status code 422" there. The client replaces it once, for all of them.
import axios from 'axios'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() } }))

import { api } from '@/api/client'

const failure = (request: Promise<unknown>) =>
  request.then(
    () => {
      throw new Error('the request should have failed')
    },
    (e: Error & { response?: { status: number; data: unknown } }) => e,
  )

describe('the message of a failed request', () => {
  it('is never axios\'s own "status code" sentence', async () => {
    server.use(http.post('*/api/v1/probe', () => HttpResponse.json({ side: 'a', reason: 'no_canonical_text' }, { status: 422 })))
    const e = await failure(api.post('/probe'))
    expect(e.message).toBe('Something went wrong. Try again.')
  })

  it('is the server\'s reason when it gave one, humanized', async () => {
    server.use(http.get('*/api/v1/probe', () => HttpResponse.json({ code: 3, message: 'INVALID_ARGUMENT: required' }, { status: 400 })))
    expect((await failure(api.get('/probe'))).message).toBe('A required value was missing.')
  })

  it('leaves the response on the error, for callers that read the body', async () => {
    server.use(http.post('*/api/v1/probe', () => HttpResponse.json({ side: 'b', reason: 'no_canonical_text' }, { status: 422 })))
    const e = await failure(api.post('/probe'))
    expect(e.response?.status).toBe(422)
    expect(e.response?.data).toEqual({ side: 'b', reason: 'no_canonical_text' })
  })

  it('says the server could not be reached when there was no response', async () => {
    server.use(http.get('*/api/v1/probe', () => HttpResponse.error()))
    expect((await failure(api.get('/probe'))).message).toBe("Can't reach the server. Check your connection and try again.")
  })

  it('covers the bare axios calls too (the presigned PUT, the public share pages)', async () => {
    server.use(http.put('http://s3.test/object', () => new HttpResponse(null, { status: 403 })))
    const e = await failure(axios.put('http://s3.test/object', 'bytes'))
    expect(e.message).toBe('Something went wrong. Try again.')
  })

  it('does not touch a cancelled request', async () => {
    const controller = new AbortController()
    controller.abort()
    const e = await failure(api.get('/probe', { signal: controller.signal }))
    expect(axios.isCancel(e)).toBe(true)
    expect(e.message).toBe('canceled')
  })
})
