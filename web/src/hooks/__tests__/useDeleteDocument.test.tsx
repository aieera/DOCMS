// useDeleteDocument hands react-query a mutationFn, and react-query calls it with a second
// argument (its mutation context). deleteDocument's second parameter is its request options, so
// the hook must wrap the call: a mock that is NOT wrapped here shows exactly what the API receives.
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import i18n from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'

const deleteDocument = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  deleteDocument,
}))

import { useDeleteDocument } from '../useDocuments'

describe('useDeleteDocument', () => {
  it('calls deleteDocument with the id and its own request options, never with the mutation context as the options', async () => {
    deleteDocument.mockReset().mockResolvedValue(undefined)
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync('d1')
    })

    expect(deleteDocument).toHaveBeenCalledTimes(1)
    // The options are the hook's (the client's own error toast off: the hook reports the failure, once).
    expect(deleteDocument.mock.calls[0]).toEqual(['d1', { suppressErrorToast: true }])
  })

  describe('when the server gives no reason', () => {
    async function fail() {
      deleteDocument.mockReset().mockRejectedValue(new Error('boom'))
      toast.error.mockReset()
      const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      const { result } = renderHook(() => useDeleteDocument(), { wrapper })
      await act(async () => {
        await result.current.mutateAsync('d1').catch(() => {})
      })
    }

    it('toasts the fallback in English', async () => {
      await fail()
      expect(toast.error).toHaveBeenCalledWith('Could not delete document')
    })

    it('toasts the fallback in Arabic under ar', async () => {
      if (!i18n.hasResourceBundle('ar', 'common')) i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await i18n.changeLanguage('ar')
      try {
        await fail()
        expect(toast.error).toHaveBeenCalledWith('تعذّر حذف المستند')
      } finally {
        await i18n.changeLanguage('en')
      }
    })
  })
})
