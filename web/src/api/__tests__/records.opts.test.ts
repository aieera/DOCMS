// PF-14: the record status and the declare dialog report their own failures, so the client's
// generic toast is switched off per call (`suppressErrorToast`). Client-side only; the request is
// unchanged, and a call that passes no option sends the same request it always did.
import { describe, it, expect, vi } from 'vitest'

import { declareRecord, freezeRecord, setVital, unfreezeRecord } from '@/api/records'
import { api } from '@/api/client'

const SILENT = { suppressErrorToast: true }

describe('api/records: the calls the record status and the declare dialog make', () => {
  it.each([
    ['declareRecord', (o?: typeof SILENT) => declareRecord('d1', 'c1', o), '/records/declare', { document_id: 'd1', category_id: 'c1' }],
    ['setVital', (o?: typeof SILENT) => setVital('r1', true, o), '/records/r1/vital', { vital: true }],
    ['freezeRecord', (o?: typeof SILENT) => freezeRecord('r1', 'why', o), '/records/r1/freeze', { reason: 'why' }],
    ['unfreezeRecord', (o?: typeof SILENT) => unfreezeRecord('r1', o), '/records/r1/unfreeze', undefined],
  ] as const)('%s forwards { suppressErrorToast } as the request config, and sends none otherwise', async (_name, call, url, body) => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} })
    try {
      await call(SILENT)
      expect(post).toHaveBeenLastCalledWith(url, body, SILENT)
      await call()
      expect(post).toHaveBeenLastCalledWith(url, body, undefined)
    } finally {
      post.mockRestore()
    }
  })
})
