// One failure, one toast, for the last four mutations that still raised two: copying a document, moving
// a folder, and granting / revoking a folder grant. Each sent the request with the client's own toast on
// (a 403, 423, 5xx or 400 has one) and let the hook's default toast report it as well. The requests now
// opt out, and the mutation reports once: its default, or the caller's `opts.onError` in its place.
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

import { useCopyDocument } from '../useDocuments'
import { useAddFolderGrant, useMoveFolder, useRemoveFolderGrant } from '../useFolders'

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)) })
const keysOf = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey))
const bodiless = (status: number) => new HttpResponse(null, { status })

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  for (const fn of Object.values(toast)) fn.mockReset()
})

type Case = {
  name: string
  /** The route the request goes to, as an msw handler maker. */
  handler: (res: () => Response) => ReturnType<typeof http.post>
  /** Runs the hook (with `opts`) and fires its mutation. */
  run: (opts?: { onError?: (e: unknown) => void }) => Promise<void>
  fallback: string
}

const fire = async <V,>(hook: () => { mutateAsync: (v: V) => Promise<unknown> }, vars: V) => {
  const { result } = renderHook(hook, { wrapper })
  await act(async () => { await result.current.mutateAsync(vars).catch(() => {}) })
}

const CASES: Case[] = [
  {
    name: 'useCopyDocument',
    handler: (res) => http.post('*/api/v1/documents/d-1/copy', res),
    run: (opts) => fire(() => useCopyDocument(opts), { id: 'd-1', folderId: 'f-2' }),
    fallback: 'Could not copy document',
  },
  {
    name: 'useMoveFolder',
    handler: (res) => http.patch('*/api/v1/folders/f-1', res) as never,
    run: (opts) => fire(() => useMoveFolder(opts), { folderId: 'f-1', newParentId: 'p-2' }),
    fallback: 'Could not move folder',
  },
  {
    name: 'useAddFolderGrant',
    handler: (res) => http.post('*/api/v1/folders/f-1/grants', res),
    run: (opts) => fire(() => useAddFolderGrant(opts), { folderId: 'f-1', granteeType: 'user' as const, granteeId: 'u-1' }),
    fallback: 'Could not grant access',
  },
  {
    name: 'useRemoveFolderGrant',
    handler: (res) => http.delete('*/api/v1/folders/f-1/grants/user/u-1', res) as never,
    run: (opts) => fire(() => useRemoveFolderGrant(opts), { folderId: 'f-1', granteeType: 'user' as const, granteeId: 'u-1' }),
    fallback: 'Could not revoke access',
  },
]

describe.each(CASES)('$name: a failed request raises one toast', ({ handler, run, fallback }) => {
  it.each([
    [403, 'You are not allowed to do this'],
    [423, 'Document is under legal hold'],
    [500, 'Database is down'],
    [400, 'Bad id'],
  ])('a %i says the server\'s reason once', async (status, message) => {
    server.use(handler(() => HttpResponse.json({ message }, { status }) as never))
    await run()
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([message])
  })

  it('a failure with an empty envelope says the fallback once', async () => {
    server.use(handler(() => HttpResponse.json({}, { status: 502 }) as never))
    await run()
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([fallback])
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(handler(() => bodiless(502) as never))
    await run()
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual([fallback])
  })

  it('the caller\'s onError takes the place of the default toast: it runs, and the hook says nothing', async () => {
    server.use(handler(() => HttpResponse.json({ message: 'nope' }, { status: 403 }) as never))
    const onError = vi.fn()
    await run({ onError })
    await settle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('what a successful call still refreshes', () => {
  it('useCopyDocument: the document lists and the folder cards', async () => {
    server.use(http.post('*/api/v1/documents/d-1/copy', () => HttpResponse.json({ id: 'd-9' })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    await fire(() => useCopyDocument(), { id: 'd-1', folderId: 'f-2' })
    expect(keysOf(spy)).toEqual(expect.arrayContaining([JSON.stringify(['documents']), JSON.stringify(['folders'])]))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('useMoveFolder: the folder caches', async () => {
    server.use(http.patch('*/api/v1/folders/f-1', () => HttpResponse.json({ id: 'f-1' })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    await fire(() => useMoveFolder(), { folderId: 'f-1', newParentId: 'p-2' })
    expect(keysOf(spy)).toEqual(expect.arrayContaining(['["folders"]', '["folder"]', '["folder-ancestors"]'].map(String)))
  })

  it('useMoveFolder sends the new parent in the body the server reads', async () => {
    let body: unknown
    server.use(http.patch('*/api/v1/folders/f-1', async ({ request }) => { body = await request.json(); return HttpResponse.json({ id: 'f-1' }) }))
    await fire(() => useMoveFolder(), { folderId: 'f-1', newParentId: 'p-2' })
    expect(body).toEqual({ new_parent_folder_id: 'p-2' })
  })

  it('the grant hooks: the folder\'s grants and Shared with me', async () => {
    server.use(
      http.post('*/api/v1/folders/f-1/grants', () => HttpResponse.json({ id: 'g-1' })),
      http.delete('*/api/v1/folders/f-1/grants/user/u-1', () => new HttpResponse(null, { status: 204 })),
    )
    const spy = vi.spyOn(qc, 'invalidateQueries')
    await fire(() => useAddFolderGrant(), { folderId: 'f-1', granteeType: 'user' as const, granteeId: 'u-1' })
    await fire(() => useRemoveFolderGrant(), { folderId: 'f-1', granteeType: 'user' as const, granteeId: 'u-1' })
    expect(keysOf(spy)).toEqual(expect.arrayContaining([JSON.stringify(['folder-grants', 'f-1']), JSON.stringify(['shared-with-me'])]))
  })
})
