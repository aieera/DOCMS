// The signatures panel in the viewer's Signatures tab: its title is a section of the page, an h2
// under the document's h1, like every other inspector section (final review C-M-12). The panel's
// strings are on the hand-back's English list (M-9); only the heading level changes here.
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/components/shared/SignatureValidityBadge', () => ({
  SignatureValidityBadge: ({ autoValidate, versionId }: { autoValidate?: boolean; versionId?: string }) => (
    <span data-testid="badge" data-auto={String(!!autoValidate)} data-version={versionId ?? ''} />
  ),
}))

import { server } from '@/test/mocks/server'

import { SignaturesPanel } from '../SignaturesPanel'
import { renderInViewer } from '../../viewer/document/__tests__/viewerTestUtils'

describe('<SignaturesPanel>', () => {
  it('titles itself with an h2, the level of the inspector sections', async () => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () => HttpResponse.json([])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Signatures' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()
  })

  // A finished ceremony should show its verdict without a click: the badge used to sit on "Unsigned"
  // until someone pressed Re-validate, on a document that had just been signed.
  it.each([
    ['completed', 'true'],
    ['pending', 'false'],
  ])('validates on open only once a request has finished (%s)', async (status, auto) => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () =>
        HttpResponse.json([{ id: 'r1', document_id: 'd1', version_id: 'v1', status, provider: 'internal', signers: [] }])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" />)
    expect(await screen.findByTestId('badge')).toHaveAttribute('data-auto', auto)
  })

  it('hands the badge the version it validates', async () => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () =>
        HttpResponse.json([{ id: 'r1', document_id: 'd1', version_id: 'v1', status: 'completed', provider: 'internal', signers: [] }])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" versionId="v7" mimeType="application/pdf" />)
    expect(await screen.findByTestId('badge')).toHaveAttribute('data-version', 'v7')
  })

  // Owner decision 6: only a PDF can be signed, and the server refuses the rest. The panel says so
  // instead of offering a request that cannot succeed.
  it('explains, instead of offering a request, that only a PDF can be signed', async () => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () => HttpResponse.json([])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" versionId="v1" mimeType="image/jpeg" />)
    expect(await screen.findByTestId('signatures-pdf-only')).toHaveTextContent(
      'Only a PDF can be signed. Convert this file to PDF and upload it as a new version to request signatures.',
    )
    expect(screen.queryByTestId('send-for-signature-link')).not.toBeInTheDocument()
    expect(screen.queryByText('Start a signature request')).not.toBeInTheDocument()
  })

  it('offers a request for a PDF', async () => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () => HttpResponse.json([])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" versionId="v1" mimeType="application/pdf" />)
    expect(await screen.findByText('Start a signature request')).toBeInTheDocument()
    expect(screen.getByTestId('send-for-signature-link')).toBeInTheDocument()
    expect(screen.queryByTestId('signatures-pdf-only')).not.toBeInTheDocument()
  })

  // Requests made before the rule are left alone: their verdict still shows.
  it('still shows the verdict of an existing request on a non-PDF', async () => {
    server.use(
      http.get('*/api/v1/signatures/document/d1', () =>
        HttpResponse.json([{ id: 'r1', document_id: 'd1', version_id: 'v1', status: 'completed', provider: 'internal', signers: [] }])),
      http.all('*/api/v1/*', () => new HttpResponse(null, { status: 404 })),
    )
    renderInViewer(<SignaturesPanel documentId="d1" versionId="v1" mimeType="image/jpeg" />)
    expect(await screen.findByTestId('badge')).toBeInTheDocument()
    expect(screen.getByTestId('signatures-pdf-only')).toBeInTheDocument()
  })
})
