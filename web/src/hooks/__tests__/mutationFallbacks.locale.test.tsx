// The fallback toast of a mutation, used when the server sent no reason of its own. useCreateFolder
// and useUpdateDocument answer the explorer's New folder, rename and tag paths; the fallback is the
// viewer's language (the hook reads the catalogue when it renders).
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from 'i18next'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'

const updateDocument = vi.hoisted(() => vi.fn())
const createFolder = vi.hoisted(() => vi.fn())
const sonner = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }))

vi.mock('@/api/documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/documents')>()),
  updateDocument,
}))
vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  createFolder,
}))
vi.mock('sonner', () => sonner)

import { useCreateFolder } from '../useFolders'
import { useUpdateDocument } from '../useDocuments'

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
    {children}
  </QueryClientProvider>
)

async function inArabic(run: () => Promise<void>) {
  i18n.addResourceBundle('ar', 'common', arCommon, true, true)
  await act(async () => { await i18n.changeLanguage('ar') })
  try {
    await run()
  } finally {
    await act(async () => { await i18n.changeLanguage('en') })
  }
}

async function failCreateFolder() {
  createFolder.mockRejectedValue(new Error('Network Error'))
  const { result } = renderHook(() => useCreateFolder(), { wrapper })
  await act(async () => {
    await result.current.mutateAsync({ workspaceId: 'ws-1', name: 'NDAs' }).catch(() => undefined)
  })
}

async function failUpdateDocument() {
  updateDocument.mockRejectedValue(new Error('Network Error'))
  const { result } = renderHook(() => useUpdateDocument(), { wrapper })
  await act(async () => {
    await result.current.mutateAsync({ id: 'd1', body: { title: 'x' } }).catch(() => undefined)
  })
}

beforeEach(() => {
  createFolder.mockReset()
  updateDocument.mockReset()
  sonner.toast.error.mockClear()
})

describe('useCreateFolder fallback message', () => {
  it('is English by default', async () => {
    await failCreateFolder()
    expect(sonner.toast.error).toHaveBeenCalledTimes(1)
    expect(sonner.toast.error).toHaveBeenCalledWith('Could not create folder')
  })

  it('is Arabic under ar', async () => {
    await inArabic(async () => {
      await failCreateFolder()
      expect(sonner.toast.error).toHaveBeenCalledTimes(1)
      expect(sonner.toast.error).toHaveBeenCalledWith('تعذّر إنشاء المجلد')
    })
  })
})

describe('useUpdateDocument fallback message', () => {
  it('is English by default', async () => {
    await failUpdateDocument()
    expect(sonner.toast.error).toHaveBeenCalledTimes(1)
    expect(sonner.toast.error).toHaveBeenCalledWith('Could not update document')
  })

  it('is Arabic under ar', async () => {
    await inArabic(async () => {
      await failUpdateDocument()
      expect(sonner.toast.error).toHaveBeenCalledTimes(1)
      expect(sonner.toast.error).toHaveBeenCalledWith('تعذّر تحديث المستند')
    })
  })
})
