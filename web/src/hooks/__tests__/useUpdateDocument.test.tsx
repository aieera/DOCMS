// useUpdateDocument has two shapes. Without options it is what every old caller got: the call is
// `updateDocument(id, body)` and a failure raises the default toast. With `onError` the caller reports
// the failure in its own words: the request goes out with `suppressErrorToast` (the client interceptor
// stays quiet) and the caller's handler replaces the default toast, so one failure is one toast.
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const updateDocument = vi.hoisted(() => vi.fn())
const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }))

vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  updateDocument,
}))
vi.mock('sonner', () => sonner)

import { useUpdateDocument } from '../useDocuments'

function setup(opts?: Parameters<typeof useUpdateDocument>[0]) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { invalidate, ...renderHook(() => useUpdateDocument(opts), { wrapper }) }
}

beforeEach(() => {
  updateDocument.mockReset().mockResolvedValue({})
  sonner.toast.error.mockClear()
})

describe('useUpdateDocument without options', () => {
  it('calls updateDocument with the id and the body alone', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: { tags: ['a'] } })
    })
    expect(updateDocument.mock.calls).toEqual([['d1', { tags: ['a'] }]])
  })

  it('refreshes the document and the lists on success', async () => {
    const { result, invalidate } = setup()
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: { title: 'x' } })
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'd1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
  })

  it('raises the default toast on failure', async () => {
    updateDocument.mockRejectedValue(new Error('nope'))
    const { result } = setup()
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: {} }).catch(() => undefined)
    })
    expect(sonner.toast.error).toHaveBeenCalledTimes(1)
    expect(sonner.toast.error).toHaveBeenCalledWith('Could not update document')
  })

  it("uses the server's words in the default toast when it sends some", async () => {
    updateDocument.mockRejectedValue({ response: { status: 409, data: { error: 'document is locked' } } })
    const { result } = setup()
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: {} }).catch(() => undefined)
    })
    expect(sonner.toast.error).toHaveBeenCalledWith('Document is locked')
  })
})

describe('useUpdateDocument with onError', () => {
  it('sends the request with the client toast switched off', async () => {
    const { result } = setup({ onError: vi.fn() })
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: { tags: [], clear_tags: true } })
    })
    expect(updateDocument.mock.calls).toEqual([['d1', { tags: [], clear_tags: true }, { suppressErrorToast: true }]])
  })

  it('hands a failure to the caller and raises no default toast', async () => {
    const boom = new Error('nope')
    updateDocument.mockRejectedValue(boom)
    const onError = vi.fn()
    const { result } = setup({ onError })
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: {} }).catch(() => undefined)
    })
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(boom)
    expect(sonner.toast.error).not.toHaveBeenCalled()
  })

  it('does not call onError on success, and still refreshes the document and the lists', async () => {
    const onError = vi.fn()
    const { result, invalidate } = setup({ onError })
    await act(async () => {
      await result.current.mutateAsync({ id: 'd1', body: { title: 'x' } })
    })
    expect(onError).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'd1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
  })
})
