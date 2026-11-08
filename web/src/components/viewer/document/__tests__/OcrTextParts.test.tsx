// The layout-skipped notice's "Run full layout analysis" (OcrTextParts). Its request goes through the
// real client to a mocked server, so the client's own toast would show here: a failure is reported
// once, by the notice (final review A-M7).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { toast } from 'sonner'

import { server } from '@/test/mocks/server'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), message: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}))

import { LayoutSkippedNotice } from '../OcrTextParts'

let rerun: { status: number; body: Record<string, unknown> }
let forced: string | null

beforeEach(() => {
  rerun = { status: 202, body: { status: 'queued', event_id: 'ev' } }
  forced = null
  server.use(
    http.post('*/api/v1/documents/:id/versions/:vid/ocr/rerun', ({ request }) => {
      forced = new URL(request.url).searchParams.get('force')
      return HttpResponse.json(rerun.body, { status: rerun.status })
    }),
  )
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast.success).mockClear()
})

function notice() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LayoutSkippedNotice documentId="d1" versionId="v1" canRerun />
    </QueryClientProvider>,
  )
}

describe('LayoutSkippedNotice', () => {
  it('runs the full layout analysis with the layout engine and says it is running', async () => {
    const user = userEvent.setup()
    notice()
    await user.click(screen.getByRole('button', { name: 'Run full layout analysis' }))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Running full layout analysis — boxes will appear when complete', expect.anything()),
    )
    expect(forced).toBe('surya')
  })

  it('says once that the rerun failed', async () => {
    rerun = { status: 500, body: { error: 'worker down' } }
    const user = userEvent.setup()
    notice()
    await user.click(screen.getByRole('button', { name: 'Run full layout analysis' }))
    // The notice reports in the mutation's error handler, after the client's interceptor has run:
    // once its toast is there, the count is final.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Layout analysis rerun failed', expect.anything()))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
