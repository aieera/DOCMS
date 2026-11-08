// listTagSuggestions takes an optional { suppressErrorToast } so the suggestions panel, which shows
// nothing for a list it cannot fetch, does not also get the client's generic toast. Without
// options the request is unchanged.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn() },
}))

import { api } from '@/api/client'
import { listTagSuggestions } from '@/api/intelligence'

beforeEach(() => {
  vi.mocked(api.get).mockReset().mockResolvedValue({ data: { suggestions: [] } })
})

describe('listTagSuggestions', () => {
  it('forwards the request config when given options', async () => {
    const SILENT = { suppressErrorToast: true }
    await expect(listTagSuggestions('d1', SILENT)).resolves.toEqual({ suggestions: [] })
    expect(api.get).toHaveBeenCalledWith('/documents/d1/tag-suggestions', SILENT)
  })

  it('passes no request config when called without options', async () => {
    await listTagSuggestions('d1')
    expect(api.get).toHaveBeenCalledWith('/documents/d1/tag-suggestions', undefined)
  })
})
