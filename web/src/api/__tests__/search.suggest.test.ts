import { describe, it, expect, vi, beforeEach } from 'vitest'

import { suggest } from '../search'
import { api } from '../client'

vi.mock('../client', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

const RESULT = { documents: [], tags: [], people: [], recent: [] }

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: RESULT })
})

describe('suggest', () => {
  it('asks /search/suggest for the term and limit and returns the body', async () => {
    await expect(suggest('acm', 5)).resolves.toBe(RESULT)
    expect(api.get).toHaveBeenCalledWith('/search/suggest', { params: { q: 'acm', limit: 5 }, signal: undefined })
  })

  it('keeps its default limit for existing callers', async () => {
    await suggest('acm')
    expect(api.get).toHaveBeenCalledWith('/search/suggest', { params: { q: 'acm', limit: 10 }, signal: undefined })
  })

  it('hands an abort signal to the request so a superseded one can be cancelled', async () => {
    const controller = new AbortController()
    await suggest('acm', 5, controller.signal)
    expect(vi.mocked(api.get).mock.calls[0][1]?.signal).toBe(controller.signal)
  })
})
