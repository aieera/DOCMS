import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/irm', () => ({
  listIrmContainers: vi.fn(async () => [
    {
      id: 'c-1', document_id: 'd-1', document_title: 'Board minutes', created_at: '2026-11-01T10:00:00Z',
      expires_at: '2026-12-01T10:00:00Z', recipient_count: 1, revoked: false,
    },
  ]),
  // What the server sends: a license has no expiry of its own, the container's governs it.
  listContainerLicenses: vi.fn(async () => [
    { license_id: 'l-1', recipient_type: 'email', recipient_ref: 'partner@example.com', open_count: 2, last_opened_at: null, revoked_at: null },
  ]),
  revokeLicense: vi.fn(),
}))

import { IrmPage } from '@/routes/_authenticated/admin/tenant/irm'

describe('protected exports', () => {
  it('shows each recipient the expiry of their container', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={qc}><IrmPage /></QueryClientProvider>)

    fireEvent.click(await screen.findByRole('button', { name: /Board minutes/ }))
    const row = (await screen.findByText('partner@example.com')).closest('tr')!
    expect(within(row).getByText(/2026/)).toBeInTheDocument()
  })
})
