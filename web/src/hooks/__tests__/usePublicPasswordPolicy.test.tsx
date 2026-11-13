import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'

import { usePublicPasswordPolicy } from '@/hooks/usePublicPasswordPolicy'
import { DEFAULT_PASSWORD_POLICY } from '@/lib/passwordPolicy'
import { server } from '@/test/mocks/server'

const RELAXED = { min_length: 8, require_upper: true, require_lower: false, require_digit: true, require_special: false }

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function serve(handler: () => Response | Promise<Response>) {
  const calls: string[] = []
  server.use(
    http.get('*/api/v1/auth/password-policy', ({ request }) => {
      calls.push(new URL(request.url).searchParams.get('tenant') ?? '')
      return handler()
    }),
  )
  return calls
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

describe('usePublicPasswordPolicy', () => {
  it('is the default while the policy loads, then the tenant policy', async () => {
    serve(() => HttpResponse.json(RELAXED))
    const { result } = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    expect(result.current).toEqual(DEFAULT_PASSWORD_POLICY)
    await waitFor(() => expect(result.current).toEqual(RELAXED))
  })

  it('asks for nothing and stays on the default while there is no tenant', async () => {
    const calls = serve(() => HttpResponse.json(RELAXED))
    const { result } = renderHook(() => usePublicPasswordPolicy(null), { wrapper })
    await new Promise((r) => setTimeout(r, 30))
    expect(result.current).toEqual(DEFAULT_PASSWORD_POLICY)
    expect(calls).toEqual([])
  })

  it('stays on the default when the server fails: the server remains the authority', async () => {
    const calls = serve(() => HttpResponse.json({ type: 'INTERNAL', message: 'internal error' }, { status: 500 }))
    const { result } = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    await waitFor(() => expect(client.getQueryState(['password-policy', 'acme'])?.status).toBe('error'))
    expect(calls).toEqual(['acme'])
    expect(result.current).toEqual(DEFAULT_PASSWORD_POLICY)
  })

  it('stays on the default when the answer is not a policy', async () => {
    serve(() => new HttpResponse('<!doctype html><html></html>', { headers: { 'Content-Type': 'text/html' } }))
    const { result } = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    await waitFor(() => expect(client.getQueryState(['password-policy', 'acme'])?.status).toBe('error'))
    expect(result.current).toEqual(DEFAULT_PASSWORD_POLICY)
  })

  it('keeps one entry for each tenant under [password-policy, tenant]', async () => {
    serve(() => HttpResponse.json(RELAXED))
    const { result } = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    await waitFor(() => expect(result.current).toEqual(RELAXED))
    expect(client.getQueryData(['password-policy', 'acme'])).toEqual(RELAXED)
    expect(client.getQueryData(['password-policy', 'other'])).toBeUndefined()
  })

  it('asks again for another tenant, and is the default again until that answers', async () => {
    const calls = serve(() => HttpResponse.json(RELAXED))
    const { result, rerender } = renderHook(({ tenant }) => usePublicPasswordPolicy(tenant), {
      wrapper,
      initialProps: { tenant: 'acme' as string | null },
    })
    await waitFor(() => expect(result.current).toEqual(RELAXED))
    rerender({ tenant: 'globex' })
    expect(result.current).toEqual(DEFAULT_PASSWORD_POLICY)
    await waitFor(() => expect(calls).toEqual(['acme', 'globex']))
  })

  it('does not ask twice for a tenant it has just read', async () => {
    const calls = serve(() => HttpResponse.json(RELAXED))
    const first = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    await waitFor(() => expect(first.result.current).toEqual(RELAXED))
    first.unmount()
    const second = renderHook(() => usePublicPasswordPolicy('acme'), { wrapper })
    expect(second.result.current).toEqual(RELAXED)
    await new Promise((r) => setTimeout(r, 30))
    expect(calls).toEqual(['acme'])
  })
})
