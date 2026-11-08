// reviewTagSuggestions takes an optional { suppressErrorToast } so the suggestions panel, which
// reports a failed review itself, does not also get the client's generic toast. Without options
// the request is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { post: vi.fn() },
}))

import { api } from '@/api/client'
import { reviewTagSuggestions } from '@/api/intelligence'

const ACTIONS = [{ suggestion_id: 's1', action: 'accept' as const }]

beforeEach(() => {
  vi.mocked(api.post).mockReset().mockResolvedValue({ data: { accepted_count: 1, rejected_count: 0 } })
})

describe('reviewTagSuggestions', () => {
  it('forwards the request config when given options', async () => {
    const SILENT = { suppressErrorToast: true }
    await expect(reviewTagSuggestions('d1', ACTIONS, SILENT)).resolves.toEqual({ accepted_count: 1, rejected_count: 0 })
    expect(api.post).toHaveBeenCalledWith('/documents/d1/tag-suggestions/review', { actions: ACTIONS }, SILENT)
  })

  it('passes no request config when called without options', async () => {
    await reviewTagSuggestions('d1', ACTIONS)
    expect(api.post).toHaveBeenCalledWith('/documents/d1/tag-suggestions/review', { actions: ACTIONS }, undefined)
  })
})
