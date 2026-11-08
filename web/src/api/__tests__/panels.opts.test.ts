// PF-14: the translation panel, the retention exemption and the findings panel report their own
// failures, so the client's generic toast is switched off per call (`suppressErrorToast`).
// Client-side only; the request is unchanged, and a call that passes no option sends the same
// request it always did.
import { describe, it, expect, vi } from 'vitest'

import { api } from '@/api/client'
import { setRetentionExempt } from '@/api/documents'
import { rescanDocument, reviewComplianceFinding } from '@/api/compliance-pii'
import { getTranslationText, requestTranslation } from '@/api/translation'

const SILENT = { suppressErrorToast: true }
const TRANSLATE = { document_id: 'd1', version_id: 'v1', target_language: 'fr' }

describe('api: the calls the translation, retention and findings panels make', () => {
  it.each([
    ['requestTranslation', (o?: typeof SILENT) => requestTranslation(TRANSLATE, o), '/intelligence/translate', TRANSLATE],
    ['setRetentionExempt', (o?: typeof SILENT) => setRetentionExempt('d1', true, 'audit', o), '/documents/d1/retention-exempt', { exempt: true, reason: 'audit' }],
    ['reviewComplianceFinding', (o?: typeof SILENT) => reviewComplianceFinding('d1', 'f1', 'remediated', 'ok', o), '/documents/d1/compliance/f1/review', { status: 'remediated', note: 'ok' }],
    ['rescanDocument', (o?: typeof SILENT) => rescanDocument('d1', o), '/admin/compliance/rescan/d1', undefined],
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

  it('getTranslationText forwards { suppressErrorToast } as the request config, and sends none otherwise', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: {} })
    try {
      await getTranslationText('t1', SILENT)
      expect(get).toHaveBeenLastCalledWith('/intelligence/translations/t1/text', SILENT)
      await getTranslationText('t1')
      expect(get).toHaveBeenLastCalledWith('/intelligence/translations/t1/text', undefined)
    } finally {
      get.mockRestore()
    }
  })
})
