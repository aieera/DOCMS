// The tenant's per-file size limit on the Upload policy page: entered in MB,
// stored in bytes, and empty means no limit.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from '@/test/renderWithProviders'
import { getUploadPolicy, setUploadPolicy, type UploadPolicy } from '@/api/uploadPolicy'

vi.mock('@/api/uploadPolicy', () => ({
  getUploadPolicy: vi.fn(),
  setUploadPolicy: vi.fn(),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
}))

import { UploadPolicyPage } from '../_authenticated/admin/tenant/upload-policy'

const MB = 1024 * 1024

function policy(over: Partial<UploadPolicy> = {}): UploadPolicy {
  return { allowed_mime_types: [], allowed_extensions: [], max_file_size_bytes: null, ...over }
}

async function renderPage(p: UploadPolicy) {
  vi.mocked(getUploadPolicy).mockResolvedValue(p)
  vi.mocked(setUploadPolicy).mockImplementation(async (v) => v)
  renderWithProviders(<UploadPolicyPage />)
  return screen.findByRole('spinbutton', { name: /maximum file size/i })
}

describe('Upload policy: maximum file size', () => {
  beforeEach(() => vi.clearAllMocks())

  it('starts empty for a tenant with no limit', async () => {
    const field = await renderPage(policy())
    expect(field).toHaveValue(null)
  })

  it('shows a stored limit in MB', async () => {
    await renderPage(policy({ max_file_size_bytes: 10 * MB }))
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: /maximum file size/i })).toHaveValue(10))
  })

  it('saves what is typed as bytes', async () => {
    const user = userEvent.setup()
    const field = await renderPage(policy())
    await user.type(field, '25')
    await user.click(screen.getByRole('button', { name: /save policy/i }))
    await waitFor(() => expect(setUploadPolicy).toHaveBeenCalledWith(policy({ max_file_size_bytes: 25 * MB })))
  })

  it('saves an emptied field as no limit', async () => {
    const user = userEvent.setup()
    await renderPage(policy({ max_file_size_bytes: 10 * MB }))
    const field = screen.getByRole('spinbutton', { name: /maximum file size/i })
    await waitFor(() => expect(field).toHaveValue(10))
    await user.clear(field)
    await user.click(screen.getByRole('button', { name: /save policy/i }))
    await waitFor(() => expect(setUploadPolicy).toHaveBeenCalledWith(policy()))
  })

  it('refuses a limit that would block every upload', async () => {
    const user = userEvent.setup()
    const field = await renderPage(policy())
    await user.type(field, '0')
    await user.click(screen.getByRole('button', { name: /save policy/i }))
    expect(await screen.findByText(/more than 0/i)).toBeInTheDocument()
    expect(setUploadPolicy).not.toHaveBeenCalled()
  })

  it('Clear all clears the limit too', async () => {
    const user = userEvent.setup()
    await renderPage(policy({ max_file_size_bytes: 10 * MB }))
    const field = screen.getByRole('spinbutton', { name: /maximum file size/i })
    await waitFor(() => expect(field).toHaveValue(10))
    await user.click(screen.getByRole('button', { name: /clear all/i }))
    expect(field).toHaveValue(null)
  })
})
