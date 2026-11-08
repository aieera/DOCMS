// A refused annotation raises one toast (final review A-M7): the client's own 403 toast is kept out
// and the layer says it once. The request goes through the real client to a mocked server, so the
// interceptor's toast would show here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'

import { server } from '@/test/mocks/server'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))
// The picture arrives through an authenticated blob fetch; here it is already there.
vi.mock('@/lib/useAuthBlob', () => ({ useAuthBlob: () => 'blob:picture' }))

import { ImageAnnotationLayer } from '../ImageAnnotationLayer'

beforeEach(() => {
  server.use(
    http.get('*/api/v1/documents/:id/versions/:vid/annotations', () => HttpResponse.json({ annotations: [] })),
    http.post('*/api/v1/documents/:id/versions/:vid/annotations', () =>
      HttpResponse.json({ error: 'not allowed' }, { status: 403 }),
    ),
  )
  vi.mocked(toast.error).mockClear()
})

describe('ImageAnnotationLayer, a refused shape', () => {
  it('says once that the annotation could not be saved', async () => {
    const user = userEvent.setup()
    render(<ImageAnnotationLayer documentId="d1" versionId="v1" imageUrl="/api/v1/documents/d1/versions/v1/download" canCreate />)
    await user.click(screen.getByTestId('tool-image-rect'))
    const surface = screen.getByTestId('image-annotation-surface')
    fireEvent.mouseDown(surface, { clientX: 10, clientY: 10 })
    fireEvent.mouseMove(surface, { clientX: 80, clientY: 60 })
    fireEvent.mouseUp(surface)
    // The layer reports in its catch, after the client's interceptor has run: once its toast is
    // there, the count is final.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not allowed'))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
