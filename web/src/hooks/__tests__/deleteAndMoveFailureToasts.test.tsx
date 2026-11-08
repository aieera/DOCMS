// One failure, one toast. A document delete or move used to raise two: the client's own (a 403, a 423,
// a 5xx, a 400 each have one) and the hook's, in the server's words. The requests now opt out of the
// client's toast and the mutation reports the failure once (the default, or the caller's `onError`
// in place of it).
//
// These run the real hooks through the real client (msw answers the request) and count the real
// `toast.error` calls of sonner (a spy), so a second toast from either side fails them.
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { server } from '@/test/mocks/server'

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { useDeleteDocument, useMoveDocument } from '../useDocuments'

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  for (const fn of Object.values(toast)) fn.mockReset()
})

/** Let the interceptor and the mutation's handler both have had their say. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)) })

describe('useDeleteDocument: a failed delete raises one toast', () => {
  it.each([
    [403, 'Only owners can delete this'],
    [500, 'Database is down'],
    [400, 'Bad id'],
  ])('a %i says the server\'s reason once', async (status, message) => {
    server.use(http.delete('*/api/v1/documents/d-1', () => HttpResponse.json({ message }, { status })))
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1').catch(() => {}) })
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(message)
  })

  // B-M4: a document held, declared a record or WORM-locked is said in the user's language
  // (lib/refusals), once, in either wire shape.
  it.each([
    [423, { type: 'LEGAL_HOLD', message: 'document is under legal hold' }, 'This document is under legal hold.'],
    [423, { message: 'Document is under legal hold' }, 'This document is under legal hold.'],
    [423, { type: 'RECORD_DECLARED', message: 'document is a declared record; immutable until disposition' }, "This document is a declared record. It can't change until its disposition."],
    [423, { type: 'WORM_LOCKED', message: 'document is WORM-locked until its retention date' }, 'This document is WORM-locked until its retention date.'],
  ])('a %i held refusal (%o) is said in the user\'s words, once', async (status, body, said) => {
    server.use(http.delete('*/api/v1/documents/d-1', () => HttpResponse.json(body, { status })))
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1').catch(() => {}) })
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(said)
  })

  it('a failure with no reason says the fallback once', async () => {
    server.use(http.delete('*/api/v1/documents/d-1', () => HttpResponse.json({}, { status: 502 })))
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1').catch(() => {}) })
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Could not delete document')
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(http.delete('*/api/v1/documents/d-1', () => new HttpResponse(null, { status: 502 })))
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1').catch(() => {}) })
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not delete document'])
  })

  it('a caller\'s onError takes the place of the default toast, and nothing else is said', async () => {
    server.use(http.delete('*/api/v1/documents/d-1', () => HttpResponse.json({ message: 'nope' }, { status: 403 })))
    const onError = vi.fn()
    const { result } = renderHook(() => useDeleteDocument({ onError }), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1').catch(() => {}) })
    await settle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('refreshes the workspace\'s folder cards and summary when the caller says where the document was, and the trash', async () => {
    server.use(http.delete('*/api/v1/documents/d-1', () => new HttpResponse(null, { status: 204 })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useDeleteDocument({ workspaceId: 'ws-1', folderId: 'f-1' }), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1') })
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey))
    for (const key of [['documents'], ['folder'], ['folders', 'ws-1'], ['workspace', 'ws-1'], ['my-trash'], ['admin-trash']]) {
      expect(keys).toContain(JSON.stringify(key))
    }
  })

  it('without a workspace it refreshes what it always did, and no workspace\'s cards', async () => {
    server.use(http.delete('*/api/v1/documents/d-1', () => new HttpResponse(null, { status: 204 })))
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useDeleteDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync('d-1') })
    const keys = spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown[] }).queryKey))
    expect(keys).toContain(JSON.stringify(['documents']))
    expect(keys).toContain(JSON.stringify(['my-trash']))
    expect(keys.some((k) => k.startsWith('["folders"') || k.startsWith('["workspace"'))).toBe(false)
  })
})

describe('useMoveDocument: a failed move raises one toast', () => {
  it.each([
    [403, 'You cannot move this document'],
    [423, 'Document is under legal hold'],
    [500, 'Database is down'],
  ])('a %i says the server\'s reason once', async (status, message) => {
    server.use(http.post('*/api/v1/documents/d-1/move', () => HttpResponse.json({ message }, { status })))
    const { result } = renderHook(() => useMoveDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync({ id: 'd-1', folderId: 'f-2' }).catch(() => {}) })
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith(message)
  })

  it('a failure with no reason says the fallback once', async () => {
    server.use(http.post('*/api/v1/documents/d-1/move', () => HttpResponse.json({}, { status: 502 })))
    const { result } = renderHook(() => useMoveDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync({ id: 'd-1', folderId: 'f-2' }).catch(() => {}) })
    await settle()
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Could not move document')
  })

  it('a bodiless 502 says the fallback once, not an empty toast', async () => {
    server.use(http.post('*/api/v1/documents/d-1/move', () => new HttpResponse(null, { status: 502 })))
    const { result } = renderHook(() => useMoveDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync({ id: 'd-1', folderId: 'f-2' }).catch(() => {}) })
    await settle()
    expect(toast.error.mock.calls.map((c) => c[0])).toEqual(['Could not move document'])
  })

  it('a caller\'s onError takes the place of the default toast', async () => {
    server.use(http.post('*/api/v1/documents/d-1/move', () => HttpResponse.json({ message: 'nope' }, { status: 403 })))
    const onError = vi.fn()
    const { result } = renderHook(() => useMoveDocument({ onError }), { wrapper })
    await act(async () => { await result.current.mutateAsync({ id: 'd-1', folderId: 'f-2' }).catch(() => {}) })
    await settle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('still sends the target in the body the server reads', async () => {
    let body: unknown
    server.use(http.post('*/api/v1/documents/d-1/move', async ({ request }) => { body = await request.json(); return HttpResponse.json({ id: 'd-1' }) }))
    const { result } = renderHook(() => useMoveDocument(), { wrapper })
    await act(async () => { await result.current.mutateAsync({ id: 'd-1', folderId: 'f-2' }) })
    expect(body).toEqual({ target_folder_id: 'f-2' })
  })
})
