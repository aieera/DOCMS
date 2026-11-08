import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'

import { server } from '@/test/mocks/server'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))

import { VideoAnnotationLayer } from '../VideoAnnotationLayer'

const SIGNED = 'https://storage.test/d1/v1.mp4?sig=abc'
let fetched: string[]

beforeEach(() => {
  fetched = []
  server.use(
    http.get('*/api/v1/documents/:id/versions/:vid/annotations', () => HttpResponse.json({ annotations: [] })),
    http.all('*', ({ request }) => {
      fetched.push(request.url)
      return new HttpResponse(null, { status: 404 })
    }),
  )
  vi.mocked(toast.error).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function layer() {
  return render(<VideoAnnotationLayer documentId="d1" versionId="v1" videoUrl={SIGNED} canCreate />)
}

describe('VideoAnnotationLayer', () => {
  // A `<video>` on the signed URL loads as it plays; the old blob path fetched the whole file into
  // memory before the first frame (final review A-I4).
  it('plays straight from the URL it is given, loading only the metadata up front', async () => {
    const { container } = layer()
    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video).toHaveAttribute('src', SIGNED)
    expect(video).toHaveAttribute('preload', 'metadata')
    await waitFor(() => expect(screen.getByTestId('annotation-toolbar')).toBeInTheDocument())
    expect(fetched).toEqual([])
  })

  // One toast per failure: the client's own 403 toast is kept out, the layer says it once.
  it('says once that a pin could not be saved', async () => {
    server.use(
      http.post('*/api/v1/documents/:id/versions/:vid/annotations', () =>
        HttpResponse.json({ error: 'not allowed' }, { status: 403 }),
      ),
    )
    vi.spyOn(window, 'prompt').mockReturnValue('Look here')
    const user = userEvent.setup()
    layer()
    await user.click(screen.getByTestId('tool-video-pin'))
    // The layer reports in its catch, after the client's interceptor has run: once its toast is
    // there, the count is final.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not allowed'))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
