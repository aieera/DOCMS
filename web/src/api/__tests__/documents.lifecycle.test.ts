// POST /documents/{id}/lifecycle: the web client the viewer's "Submit for approval" uses. The action
// is the proto enum name (LifecycleAction in proto/sedoc/v1/common.proto), and an absent reason is
// omitted, not sent empty.
import { describe, it, expect, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/mocks/server'

import { transitionLifecycle, type LifecycleAction } from '@/api/documents'
import { api } from '@/api/client'

describe('api/documents transitionLifecycle', () => {
  it('posts the enum name of the action and leaves the reason out when there is none', async () => {
    let body: Record<string, unknown> = {}
    let path = ''
    server.use(
      http.post('*/api/v1/documents/:id/lifecycle', async ({ request }) => {
        path = new URL(request.url).pathname
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 'd1', lifecycle_state: 'in_review' })
      }),
    )

    const doc = await transitionLifecycle('d1', 'submit_for_review')

    expect(path).toBe('/api/v1/documents/d1/lifecycle')
    expect(body).toEqual({ action: 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW' })
    expect('reason' in body).toBe(false)
    expect(doc.lifecycle_state).toBe('in_review')
  })

  it('sends the reason when given', async () => {
    let body: Record<string, unknown> = {}
    server.use(
      http.post('*/api/v1/documents/:id/lifecycle', async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 'd1' })
      }),
    )

    await transitionLifecycle('d1', 'apply_hold', 'Matter 12')

    expect(body).toEqual({ action: 'LIFECYCLE_ACTION_APPLY_HOLD', reason: 'Matter 12' })
  })

  it.each<[LifecycleAction, string]>([
    ['submit_for_review', 'LIFECYCLE_ACTION_SUBMIT_FOR_REVIEW'],
    ['approve', 'LIFECYCLE_ACTION_APPROVE'],
    ['reject', 'LIFECYCLE_ACTION_REJECT'],
    ['supersede', 'LIFECYCLE_ACTION_SUPERSEDE'],
    ['archive', 'LIFECYCLE_ACTION_ARCHIVE'],
    ['dispose', 'LIFECYCLE_ACTION_DISPOSE'],
    ['apply_hold', 'LIFECYCLE_ACTION_APPLY_HOLD'],
    ['release_hold', 'LIFECYCLE_ACTION_RELEASE_HOLD'],
    ['restore', 'LIFECYCLE_ACTION_RESTORE'],
  ])('maps %s to %s', async (action, wire) => {
    let body: Record<string, unknown> = {}
    server.use(
      http.post('*/api/v1/documents/:id/lifecycle', async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ id: 'd1' })
      }),
    )
    await transitionLifecycle('d1', action)
    expect(body.action).toBe(wire)
  })

  // PF-14: the page reports the failure itself (409 no version, 423 legal hold), so the client's
  // generic toast is switched off per call. Client-side only; the request is unchanged.
  it('forwards { suppressErrorToast } as the request config, and passes none otherwise', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { id: 'd1' } })
    try {
      const SILENT = { suppressErrorToast: true }
      await transitionLifecycle('d1', 'approve', undefined, SILENT)
      expect(post).toHaveBeenLastCalledWith('/documents/d1/lifecycle', { action: 'LIFECYCLE_ACTION_APPROVE' }, SILENT)
      await transitionLifecycle('d1', 'approve')
      expect(post).toHaveBeenLastCalledWith('/documents/d1/lifecycle', { action: 'LIFECYCLE_ACTION_APPROVE' }, undefined)
    } finally {
      post.mockRestore()
    }
  })
})
