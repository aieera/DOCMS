import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse, delay } from 'msw'
import type { ComponentType } from 'react'
import { toast } from 'sonner'

import { server } from '@/test/mocks/server'
import { Route } from '../erp'

// QA: "ERP Documents is stuck on 'Loading customers…' and never sends the
// request." It did send it. The BFF behind the auth proxy was unreachable, each
// attempt took 30 s and the app-wide `retry: 1` doubled that, and when it finally
// failed the page said "No customers provisioned yet", which nobody knew.

const CUSTOMERS = '*/api/v1/integrations/erp/customers'
const Page = Route.options.component as ComponentType

// main.tsx's defaults: the page must not inherit a silent second minute.
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: 1, retryDelay: 1 } } })
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  )
}

const unreachable = () => HttpResponse.json({ error: 'integration service unreachable' }, { status: 502 })

describe('ERP Documents: the customer list', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('shows a loading state while it waits, and never the empty state', async () => {
    server.use(http.get(CUSTOMERS, async () => { await delay('infinite'); return HttpResponse.json({}) }))
    renderPage()
    expect(await screen.findByTestId('erp-customers-loading')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Loading customers…' })).toBeInTheDocument()
    expect(screen.queryByText('No customers provisioned yet')).not.toBeInTheDocument()
  })

  it('says the connection failed when the BFF cannot be reached, not that there are no customers', async () => {
    server.use(http.get(CUSTOMERS, unreachable))
    renderPage()
    expect(await screen.findByText(/Couldn’t reach the ERP connection/)).toBeInTheDocument()
    expect(screen.queryByText('No customers provisioned yet')).not.toBeInTheDocument()
    expect(screen.queryByTestId('erp-customers-loading')).not.toBeInTheDocument()
    // The picker has nothing to offer, and says so rather than "Select a customer…".
    expect(screen.getByRole('combobox', { name: 'Select customer' })).toBeDisabled()
    expect(screen.getByRole('option', { name: 'Customers unavailable' })).toBeInTheDocument()
  })

  it('tries once: a failure is the answer, and Retry is the user’s', async () => {
    let calls = 0
    server.use(http.get(CUSTOMERS, () => { calls += 1; return unreachable() }))
    renderPage()
    await screen.findByText(/Couldn’t reach the ERP connection/)
    expect(calls).toBe(1)
  })

  it('reports the failure once, on the page, with no toast on top', async () => {
    // The client's interceptor raises its "Server error" through sonner directly.
    const error = vi.spyOn(toast, 'error')
    server.use(http.get(CUSTOMERS, unreachable))
    renderPage()
    await screen.findByText(/Couldn’t reach the ERP connection/)
    expect(error).not.toHaveBeenCalled()
  })

  it('Retry asks again and shows the customers once the BFF is back', async () => {
    let up = false
    server.use(http.get(CUSTOMERS, () => (up
      ? HttpResponse.json({ items: [{ customer_ref: 'C-1', name: 'Nazeeb' }] })
      : unreachable())))
    const user = userEvent.setup()
    renderPage()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    up = true
    await user.click(retry)
    expect(await screen.findByRole('option', { name: 'Nazeeb (C-1)' })).toBeInTheDocument()
    expect(screen.getByText('Select a customer')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t reach the ERP connection/)).not.toBeInTheDocument()
  })

  it('tells someone without access that it is a matter of access, not of the connection', async () => {
    server.use(http.get(CUSTOMERS, () => HttpResponse.json({ error: 'forbidden' }, { status: 403 })))
    renderPage()
    expect(await screen.findByText('Only owners and administrators can browse ERP files.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('keeps the honest empty state for a BFF that answered with no customers', async () => {
    server.use(http.get(CUSTOMERS, () => HttpResponse.json({ items: [] })))
    renderPage()
    expect(await screen.findByText('No customers provisioned yet')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByTestId('erp-customers-loading')).not.toBeInTheDocument())
  })
})
