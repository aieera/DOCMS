import { describe, it, expect } from 'vitest'
import { http, HttpResponse } from 'msw'

import { updateWorkspace } from '@/api/workspaces'
import { server } from '@/test/mocks/server'

describe('updateWorkspace', () => {
  it('sends the name and the description in the PATCH body, an empty description included', async () => {
    let body: unknown
    server.use(
      http.patch('*/api/v1/workspaces/w1', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ id: 'w1', name: 'New' })
      }),
    )

    await updateWorkspace('w1', { name: 'New', description: '' })

    expect(body).toEqual({ name: 'New', description: '' })
  })

  // UpdateWorkspaceRequest.description is a plain proto3 string: a body without it reaches the
  // repo as "" and wipes the stored description (BB-211). The type makes the omission a compile
  // error, so the bug class cannot come back through a new caller. (`tsc --noEmit` checks this
  // file: an unused @ts-expect-error is itself an error.)
  it('does not type-check a body without the description', () => {
    const neverCalled = () => {
      // @ts-expect-error the description is required
      void updateWorkspace('w1', { name: 'New' })
      // @ts-expect-error the name is required
      void updateWorkspace('w1', { description: 'Only this' })
    }
    expect(neverCalled).toBeTypeOf('function')
  })
})
