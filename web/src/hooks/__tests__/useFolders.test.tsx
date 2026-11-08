// useFolders: the `enabled` option holds the request back without changing the cache key, and
// a rename, move or delete refreshes the per-folder detail (['folder', id]) and the explorer's
// ancestors chain (['folder-ancestors', id, parentId]) along with the folder lists. A folder's name, parent and existence
// are all on the detail, so leaving it stale shows a renamed folder under its old name.

import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import i18n from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import arCommon from '../../../public/locales/ar/common.json'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const getFolders = vi.hoisted(() => vi.fn())
const updateFolder = vi.hoisted(() => vi.fn())
const deleteFolder = vi.hoisted(() => vi.fn())

vi.mock('@/api/workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workspaces')>()),
  getFolders,
  updateFolder,
  deleteFolder,
}))

import { useDeleteFolder, useFolders, useMoveFolder, useRenameFolder } from '../useFolders'

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

const DETAIL = ['folder', 'f1']
const CHAIN = ['folder-ancestors', 'f1', 'p1']
const LIST = ['folders', 'ws-1', 'root']
const isInvalidated = (key: unknown[]) => client.getQueryState(key)?.isInvalidated === true

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  getFolders.mockReset().mockResolvedValue([])
  updateFolder.mockReset().mockResolvedValue({})
  deleteFolder.mockReset().mockResolvedValue(undefined)
  for (const key of [DETAIL, CHAIN, LIST]) client.setQueryData(key, { seeded: true })
})

describe('useFolders', () => {
  it('does not request while enabled is false, under the same key as the enabled query', async () => {
    const { result, rerender } = renderHook(({ on }: { on: boolean }) => useFolders('ws-1', 'p1', { enabled: on }), {
      wrapper,
      initialProps: { on: false },
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(getFolders).not.toHaveBeenCalled()
    expect(result.current.isPending).toBe(true)

    rerender({ on: true })
    await waitFor(() => expect(getFolders).toHaveBeenCalledWith('ws-1', 'p1'))
    await waitFor(() => expect(client.getQueryData(['folders', 'ws-1', 'p1'])).toEqual([]))
  })

  it('asks for the client\'s own error toast off only when told to', async () => {
    renderHook(() => useFolders('ws-1', 'p1', { suppressErrorToast: true }), { wrapper })
    await waitFor(() => expect(getFolders).toHaveBeenCalledWith('ws-1', 'p1', { suppressErrorToast: true }))
  })

  it('makes the same request as before when not told to: no third argument', async () => {
    renderHook(() => useFolders('ws-1', 'p1'), { wrapper })
    await waitFor(() => expect(getFolders).toHaveBeenCalledTimes(1))
    expect(getFolders.mock.calls[0]).toEqual(['ws-1', 'p1'])
  })

  it('requests by default', async () => {
    renderHook(() => useFolders('ws-1'), { wrapper })
    await waitFor(() => expect(getFolders).toHaveBeenCalledWith('ws-1', undefined))
  })
})

describe('folder mutations refresh the folder detail, its ancestors chain and the lists', () => {
  it.each([
    ['rename', () => useRenameFolder(), { folderId: 'f1', name: 'New' }],
    ['move', () => useMoveFolder(), { folderId: 'f1', newParentId: 'p2' }],
    ['delete', () => useDeleteFolder(), 'f1'],
  ] as const)('%s', async (_name, useHook, vars) => {
    const { result } = renderHook(() => useHook() as { mutate: (v: unknown) => void }, { wrapper })
    result.current.mutate(vars)
    await waitFor(() => expect(isInvalidated(DETAIL)).toBe(true))
    expect(isInvalidated(CHAIN)).toBe(true)
    expect(isInvalidated(LIST)).toBe(true)
  })
})

describe('useDeleteFolder: the fallback toast when the server gives no reason', () => {
  async function fail() {
    deleteFolder.mockRejectedValue(new Error('boom'))
    toast.error.mockReset()
    const { result } = renderHook(() => useDeleteFolder(), { wrapper })
    await act(async () => {
      await result.current.mutateAsync('f1').catch(() => {})
    })
  }

  it('is English', async () => {
    await fail()
    expect(toast.error).toHaveBeenCalledWith('Could not delete folder')
  })

  it('is Arabic under ar', async () => {
    if (!i18n.hasResourceBundle('ar', 'common')) i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await i18n.changeLanguage('ar')
    try {
      await fail()
      expect(toast.error).toHaveBeenCalledWith('تعذّر حذف المجلد')
    } finally {
      await i18n.changeLanguage('en')
    }
  })
})
