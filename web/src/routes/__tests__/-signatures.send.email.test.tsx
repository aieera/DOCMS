// QA 2026-11-07: the send-for-signature form accepted "kk" as a signer's
// address. The form says what is wrong next to the field and will not send;
// the server refuses it as well (400) and its message is shown.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import enCommon from '../../../public/locales/en/common.json'

const createRequest = vi.fn()
vi.mock('@/api/signatures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/signatures')>()),
  createRequest: (...a: unknown[]) => createRequest(...a),
}))
vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  getVersions: () => Promise.resolve([{ id: 'v-1', version_number: 1 }]),
}))
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }))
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
const INVALID = enCommon.signing.send.email_invalid

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <Page />
    </QueryClientProvider>,
  )
}

async function fill(email: string) {
  fireEvent.click(screen.getByTestId('esign-provider-internal'))
  fireEvent.change(screen.getByTestId('recipient-email-0'), { target: { value: email } })
  fireEvent.change(screen.getByTestId('recipient-name-0'), { target: { value: 'K' } })
}

beforeEach(() => {
  createRequest.mockReset().mockResolvedValue({ id: 'r-1', signers: [] })
  toastError.mockReset()
})

describe('send for signature: signer addresses', () => {
  it('names a bad address at its field and does not send', async () => {
    renderPage()
    await fill('kk')
    expect(await screen.findByText(INVALID)).toBeInTheDocument()
    expect(screen.getByTestId('recipient-email-0')).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(screen.getByTestId('esign-send')).toBeDisabled())
    fireEvent.click(screen.getByTestId('esign-send'))
    expect(createRequest).not.toHaveBeenCalled()
  })

  it('accepts an internationalised address and sends it trimmed', async () => {
    renderPage()
    await fill('  user@bücher.example ')
    expect(screen.queryByText(INVALID)).not.toBeInTheDocument()
    expect(screen.getByTestId('recipient-email-0')).not.toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(screen.getByTestId('esign-send')).toBeEnabled())
    fireEvent.click(screen.getByTestId('esign-send'))
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1))
    const input = createRequest.mock.calls[0][0] as { signers: { email: string }[] }
    expect(input.signers[0].email).toBe('user@bücher.example')
  })

  it('does not scold an empty field before anything is typed', async () => {
    renderPage()
    await screen.findByTestId('recipient-email-0')
    expect(screen.queryByText(INVALID)).not.toBeInTheDocument()
  })
})
