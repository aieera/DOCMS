// Owner decision 6: only a PDF can be signed, and the server refuses a request on anything else
// (422 SIGNATURE_NOT_PDF). The send page says so for a document whose current version is not a
// PDF, and does not offer Send.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const getVersions = vi.fn()
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: (...a: unknown[]) => getVersions(...a),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    ...opts,
    useParams: () => ({ documentId: 'd-1' }),
  }),
}))

import { Route } from '../_authenticated/signatures.send.$documentId'

const Page = (Route as unknown as { component: () => ReactNode }).component

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <Page />
    </QueryClientProvider>,
  )
}

const version = (n: number, mime: string) => ({
  id: `v-${n}`, document_id: 'd-1', version_number: n, mime_type: mime,
  size_bytes: 10, created_by: 'u', created_by_name: 'U', created_at: '2026-11-08T00:00:00Z',
})

beforeEach(() => getVersions.mockReset())

describe('send for signature: only a PDF', () => {
  it('explains and offers no Send when the current version is not a PDF', async () => {
    // An older PDF version does not make the current JPEG signable.
    getVersions.mockResolvedValue([version(1, 'application/pdf'), version(2, 'image/jpeg')])
    renderPage()
    expect(await screen.findByTestId('signatures-pdf-only')).toHaveTextContent('Only a PDF can be signed.')
    expect(screen.getByTestId('esign-send')).toBeDisabled()
  })

  it('has no such note for a PDF', async () => {
    getVersions.mockResolvedValue([version(1, 'image/jpeg'), version(2, 'application/pdf')])
    renderPage()
    await waitFor(() => expect(getVersions).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('recipient-list')).toBeInTheDocument())
    expect(screen.queryByTestId('signatures-pdf-only')).not.toBeInTheDocument()
  })
})
