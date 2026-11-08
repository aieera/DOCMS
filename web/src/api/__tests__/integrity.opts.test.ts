// PF-14: the Verify action and the WORM lock dialog report their own failures, so the client's
// generic toast is switched off per call (`suppressErrorToast`). Client-side only; the request is
// unchanged, and a call that passes no option sends the same request it always did.
import { describe, it, expect, vi } from 'vitest'

import { getDocumentMerkleProof, wormLock } from '@/api/integrity'
import { api } from '@/api/client'

const SILENT = { suppressErrorToast: true }

describe('api/integrity getDocumentMerkleProof', () => {
  it('asks for the document\'s proof, and forwards { suppressErrorToast } in the request config', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { valid: true } })
    try {
      await getDocumentMerkleProof('d1', SILENT)
      expect(get).toHaveBeenLastCalledWith('/audit/merkle-proof', {
        params: { resource_type: 'document', resource_id: 'd1' },
        suppressErrorToast: true,
      })
      await getDocumentMerkleProof('d1')
      expect(get).toHaveBeenLastCalledWith('/audit/merkle-proof', {
        params: { resource_type: 'document', resource_id: 'd1' },
      })
    } finally {
      get.mockRestore()
    }
  })
})

describe('api/integrity wormLock', () => {
  it('posts the day and the mode, and forwards { suppressErrorToast } as the request config', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { status: 'ok' } })
    try {
      await wormLock('d1', '2027-01-01T00:00:00.000Z', 'COMPLIANCE', SILENT)
      expect(post).toHaveBeenLastCalledWith(
        '/documents/d1/worm-lock',
        { retain_until: '2027-01-01T00:00:00.000Z', mode: 'COMPLIANCE' },
        SILENT,
      )
      await wormLock('d1', '2027-01-01T00:00:00.000Z')
      expect(post).toHaveBeenLastCalledWith(
        '/documents/d1/worm-lock',
        { retain_until: '2027-01-01T00:00:00.000Z', mode: 'COMPLIANCE' },
        undefined,
      )
    } finally {
      post.mockRestore()
    }
  })
})
