// POST /documents/{id}/redact: drawn regions are queued for a burned-in redacted version (202).
// Page is 0-based and the box is in PDF points from the top-left of the unrotated page.
import { describe, it, expect, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/mocks/server'

import { applyRedaction, listRedactionCandidates, redactRegions, reviewRedactionCandidate, type RedactRegionsBody } from '@/api/redaction'
import { api } from '@/api/client'

const BODY: RedactRegionsBody = {
  reason: 'PII',
  version_id: 'v1',
  regions: [{ page: 0, x: 72, y: 100, width: 90, height: 12 }],
}

describe('api/redaction redactRegions', () => {
  it('posts the reason, version and regions to /redact and returns the queued job', async () => {
    let path = ''
    let body: unknown
    server.use(
      http.post('*/api/v1/documents/:id/redact', async ({ request }) => {
        path = new URL(request.url).pathname
        body = await request.json()
        return HttpResponse.json(
          { redaction_id: 'r1', document_id: 'd1', status: 'queued', created_at: '2026-11-03T10:00:00Z' },
          { status: 202 },
        )
      }),
    )

    const res = await redactRegions('d1', BODY)

    expect(path).toBe('/api/v1/documents/d1/redact')
    expect(body).toEqual(BODY)
    expect(res).toEqual({ redaction_id: 'r1', document_id: 'd1', status: 'queued', created_at: '2026-11-03T10:00:00Z' })
    expect(res.status).toBe('queued')
  })

  it('sends an optional region label as given', async () => {
    let body: RedactRegionsBody | undefined
    server.use(
      http.post('*/api/v1/documents/:id/redact', async ({ request }) => {
        body = (await request.json()) as RedactRegionsBody
        return HttpResponse.json({ redaction_id: 'r1', document_id: 'd1', status: 'queued', created_at: '' }, { status: 202 })
      }),
    )
    await redactRegions('d1', { ...BODY, regions: [{ page: 2, x: 1, y: 2, width: 3, height: 4, label: 'SSN' }] })
    expect(body?.regions).toEqual([{ page: 2, x: 1, y: 2, width: 3, height: 4, label: 'SSN' }])
  })

  // PF-14: the apply dialog reports the failure itself, so the client's generic toast is switched
  // off per call. Client-side only; the request is unchanged.
  it('forwards { suppressErrorToast } as the request config, and passes none otherwise', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { status: 'queued' } })
    try {
      const SILENT = { suppressErrorToast: true }
      await redactRegions('d1', BODY, SILENT)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redact', BODY, SILENT)
      await redactRegions('d1', BODY)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redact', BODY, undefined)
    } finally {
      post.mockRestore()
    }
  })
})

// PF-14 (Task 13): the queue and the overlay report their own failures, so the review, apply and
// list calls take the same additive option. Nothing changes for a caller that does not pass it.
describe('api/redaction candidate calls forward { suppressErrorToast }', () => {
  const SILENT = { suppressErrorToast: true }

  it('review and apply pass it as the request config, and nothing otherwise', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} })
    try {
      await reviewRedactionCandidate('d1', 'c1', 'approve', undefined, SILENT)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redaction/candidates/c1/review', { action: 'approve', note: undefined }, SILENT)
      await reviewRedactionCandidate('d1', 'c1', 'reject')
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redaction/candidates/c1/review', { action: 'reject', note: undefined }, undefined)
      await applyRedaction('d1', 'v1', true, SILENT)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redaction/apply', { version_id: 'v1', force_admin_approve: true }, SILENT)
      await applyRedaction('d1', 'v1')
      expect(post).toHaveBeenLastCalledWith('/documents/d1/redaction/apply', { version_id: 'v1', force_admin_approve: false }, undefined)
    } finally {
      post.mockRestore()
    }
  })

  it('list keeps its params and adds the option beside them', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { candidates: [], total: 0, limit: 500, offset: 0 } })
    try {
      await listRedactionCandidates('d1', { version_id: 'v1', limit: 500 }, SILENT)
      expect(get).toHaveBeenLastCalledWith('/documents/d1/redaction-candidates', { params: { version_id: 'v1', limit: 500 }, suppressErrorToast: true })
      await listRedactionCandidates('d1', { status: 'pending' })
      expect(get).toHaveBeenLastCalledWith('/documents/d1/redaction-candidates', { params: { status: 'pending' } })
    } finally {
      get.mockRestore()
    }
  })
})
