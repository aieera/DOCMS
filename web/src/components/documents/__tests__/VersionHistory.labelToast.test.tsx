// Naming a version: a refused label raises one toast. The row reports the failure itself (the
// server's reason, else its own sentence) and used to leave the client's toast on as well, so a
// 403 said it twice.
//
// The real row runs through the real client (msw answers the requests), and the toasts are counted at
// sonner (a spy).
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/hooks/useUpload', () => ({ useUpload: () => ({ uploadVersion: vi.fn(), uploadFiles: vi.fn() }) }))

import { VersionHistory } from '../VersionHistory'

const VERSION = { id: 'ver-1', document_id: 'doc-1', version_number: 3, size_bytes: 2048, created_by: 'u-1', created_by_name: 'Alice', created_at: '2026-05-22T00:00:00Z' }

beforeEach(() => {
  for (const fn of Object.values(toast)) fn.mockReset()
  server.use(http.get('*/api/v1/documents/doc-1/versions', () => HttpResponse.json({ versions: [VERSION] })))
})

async function nameTheVersion() {
  const user = userEvent.setup()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={qc}><VersionHistory documentId="doc-1" /></QueryClientProvider>)
  await user.click(await screen.findByTestId('version-name-cta-ver-1'))
  await user.type(screen.getByTestId('version-label-input-ver-1'), 'Signed copy{Enter}')
}

async function errorToasts() {
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 50))
  return toast.error.mock.calls.map((c) => c[0])
}

describe('VersionHistory: a refused label', () => {
  it.each([
    [403, 'You need edit access to name a version'],
    [423, 'Document is under legal hold'],
    [500, 'Database is down'],
  ])('a %i says the server\'s reason once', async (status, message) => {
    server.use(http.patch('*/api/v1/documents/doc-1/versions/ver-1/label', () => HttpResponse.json({ message }, { status })))
    await nameTheVersion()
    expect(await errorToasts()).toEqual([message])
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a failure with no reason says the row\'s own sentence once', async () => {
    server.use(http.patch('*/api/v1/documents/doc-1/versions/ver-1/label', () => HttpResponse.json({}, { status: 502 })))
    await nameTheVersion()
    expect(await errorToasts()).toEqual(['Could not update version label'])
  })

  it('a bodiless 502 says the row\'s own sentence once, not an empty toast', async () => {
    server.use(http.patch('*/api/v1/documents/doc-1/versions/ver-1/label', () => new HttpResponse(null, { status: 502 })))
    await nameTheVersion()
    expect(await errorToasts()).toEqual(['Could not update version label'])
  })

  it('a label that is saved raises no error', async () => {
    server.use(http.patch('*/api/v1/documents/doc-1/versions/ver-1/label', () => HttpResponse.json({ ...VERSION, label: 'Signed copy' })))
    await nameTheVersion()
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(toast.error).not.toHaveBeenCalled()
  })
})
