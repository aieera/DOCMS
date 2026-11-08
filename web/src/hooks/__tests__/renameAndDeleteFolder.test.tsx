// useRenameFolder and useDeleteFolder: the failure is the mutation's, once. The request opts out of the
// client's own toast, and `opts.onError` (hook-level, like useUpdateWorkspace's) takes the place of the
// default toast, where a per-call `mutate` handler would have been run in addition to it. A deleted
// folder goes to the trash, so the trash listings refresh with the folder caches.
//
// Real hooks, real client (msw answers), real `toast.error` counts at sonner (a spy).
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { useDeleteFolder, useRenameFolder } from '../useFolders'

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)) })
const invalidated = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey))

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  for (const fn of Object.values(toast)) fn.mockReset()
})

describe('useRenameFolder', () => {
  const refuse = (status: number, message: string) =>
    server.use(http.patch('*/api/v1/folders/f-1', () => HttpResponse.json({ message }, { status })))
  const rename = (result: { current: { mutateAsync: (v: { folderId: string; name: string }) => Promise<unknown> } }) =>
    act(async () => { await result.current.mutateAsync({ folderId: 'f-1', name: 'Deals' }).catch(() => {}) })

  it.each([
    [409, 'A folder with that name already exists'],
    [403, 'Only folder owners can rename it'],
  ])('a %i with no handler of the caller\'s says the server\'s reason once (the default)', async (status, message) => {
    refuse(status, message)
    const { result } = renderHook(() => useRenameFolder(), { wrapper })
    await rename(result)
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([message])
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(http.patch('*/api/v1/folders/f-1', () => new HttpResponse(null, { status: 502 })))
    const { result } = renderHook(() => useRenameFolder(), { wrapper })
    await rename(result)
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not rename folder'])
  })

  it('the caller\'s onError takes the place of the default toast: it runs, and the hook says nothing', async () => {
    refuse(403, 'Only folder owners can rename it')
    const onError = vi.fn()
    const { result } = renderHook(() => useRenameFolder({ onError }), { wrapper })
    await rename(result)
    await settle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a rename that goes through refreshes the folder caches and says nothing', async () => {
    server.use(http.patch('*/api/v1/folders/f-1', () => HttpResponse.json({ id: 'f-1', name: 'Deals' })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useRenameFolder(), { wrapper })
    await rename(result)
    for (const key of [['folders'], ['folder'], ['folder-ancestors']]) expect(invalidated(spy)).toContain(JSON.stringify(key))
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('useDeleteFolder', () => {
  const refuse = (status: number, message: string) =>
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({ message }, { status })))
  const remove = (result: { current: { mutateAsync: (id: string) => Promise<unknown> } }) =>
    act(async () => { await result.current.mutateAsync('f-1').catch(() => {}) })

  it.each([
    [403, 'Only folder owners can delete it'],
    [423, 'Folder is locked'],
    [409, 'Folder is not empty'],
  ])('a %i with no handler of the caller\'s says the server\'s reason once (the default)', async (status, message) => {
    refuse(status, message)
    const { result } = renderHook(() => useDeleteFolder(), { wrapper })
    await remove(result)
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([message])
  })

  it('a failure with no reason says the fallback once', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => HttpResponse.json({}, { status: 502 })))
    const { result } = renderHook(() => useDeleteFolder(), { wrapper })
    await remove(result)
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not delete folder'])
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => new HttpResponse(null, { status: 502 })))
    const { result } = renderHook(() => useDeleteFolder(), { wrapper })
    await remove(result)
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not delete folder'])
  })

  it('the caller\'s onError takes the place of the default toast: it runs, and the hook says nothing', async () => {
    refuse(403, 'Only folder owners can delete it')
    const onError = vi.fn()
    const { result } = renderHook(() => useDeleteFolder({ onError }), { wrapper })
    await remove(result)
    await settle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('a deleted folder refreshes the folder caches and both halves of the trash', async () => {
    server.use(http.delete('*/api/v1/folders/f-1', () => new HttpResponse(null, { status: 204 })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useDeleteFolder(), { wrapper })
    await remove(result)
    for (const key of [['folders'], ['folder'], ['folder-ancestors'], ['my-trash'], ['admin-trash'], ['admin-trash-folders']]) {
      expect(invalidated(spy)).toContain(JSON.stringify(key))
    }
  })
})
