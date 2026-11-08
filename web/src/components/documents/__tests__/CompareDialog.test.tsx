import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { CompareDialog } from '../CompareDialog'

function renderDialog() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <CompareDialog open onOpenChange={() => {}} baseDocumentId="doc-a" baseDocumentTitle="scan.png" />
    </QueryClientProvider>,
  )
}

async function compareWithOther(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByPlaceholderText('Search for the other document…'), 'co')
  await user.click(await screen.findByRole('button', { name: /contract\.pdf/ }))
  await user.click(screen.getByRole('button', { name: 'Compare with contract.pdf' }))
}

describe('CompareDialog refusals', () => {
  beforeEach(() => {
    for (const fn of Object.values(toast)) fn.mockReset()
    server.use(
      http.get('*/api/v1/search', () => HttpResponse.json({ results: [{ document_id: 'doc-b', title: 'contract.pdf' }] })),
    )
  })

  it.each([
    ['a', 'scan.png'],
    ['b', 'contract.pdf'],
  ])('side %s with no text names that document, in place and once', async (side, title) => {
    server.use(http.post('*/api/v1/compare', () => HttpResponse.json({ side, reason: 'no_canonical_text' }, { status: 422 })))
    const user = userEvent.setup()
    renderDialog()
    await compareWithOther(user)

    const message = await screen.findByRole('alert')
    expect(within(message).getByText(new RegExp(title.replace('.', '\\.')))).toBeInTheDocument()
    expect(message).toHaveTextContent(/no text to compare/i)
    expect(message).not.toHaveTextContent(/status code|422/)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('says the server\'s reason for any other refusal, without a code', async () => {
    server.use(http.post('*/api/v1/compare', () => HttpResponse.json({ error: 'comparing a document to itself' }, { status: 400 })))
    const user = userEvent.setup()
    renderDialog()
    await compareWithOther(user)

    expect(await screen.findByRole('alert')).toHaveTextContent('Comparing a document to itself')
    expect(toast.error).not.toHaveBeenCalled()
  })
})
