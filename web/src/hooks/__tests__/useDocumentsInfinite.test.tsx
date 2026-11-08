// Cursor pagination for the workspace/folder browser.
//
// Two failures this locks down, both of which shipped:
//   1. No pagination at all — the browser rendered only the first page
//      (20 rows) with no pager, so document #21+ in a folder was
//      unreachable. Ingesting a mailbox put 28 files in one folder and the
//      attachment the user was looking for sat at #25.
//   2. The wrong param name. page_token lives inside the nested
//      `pagination` message, so grpc-gateway binds it as
//      `pagination.page_token`; a plain `?page_token=` is silently ignored
//      and the server replays page 1 — identical rows forever.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { useDocumentsInfinite, documentsFromPages } from '../useDocuments'

const getDocuments = vi.hoisted(() => vi.fn())
vi.mock('@/api/documents', () => ({
  getDocuments,
  getDocument: vi.fn(),
  updateDocument: vi.fn(),
  deleteDocument: vi.fn(),
  moveDocument: vi.fn(),
  copyDocument: vi.fn(),
}))

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const page = (ids: string[], next: string) => ({
  documents: ids.map((id) => ({ id, title: `${id}.pdf` })),
  pagination: { next_page_token: next, total_count: '-1' },
})

// A block body: a returned function would be run by vitest as the test's cleanup.
beforeEach(() => {
  getDocuments.mockReset()
})

describe('useDocumentsInfinite', () => {
  it('sends the cursor as pagination.page_token, not page_token', async () => {
    getDocuments
      .mockResolvedValueOnce(page(['a'], 'CURSOR1'))
      .mockResolvedValueOnce(page(['b'], ''))

    const { result } = renderHook(() => useDocumentsInfinite('ws1', { folder_id: 'f1' }), { wrapper })
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))

    result.current.fetchNextPage()
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))

    const secondCallParams = getDocuments.mock.calls[1][1]
    expect(secondCallParams).toEqual({ folder_id: 'f1', 'pagination.page_token': 'CURSOR1' })
    // The spelling grpc-gateway drops on the floor.
    expect(secondCallParams).not.toHaveProperty('page_token')
  })

  it('stops when the server returns an empty token', async () => {
    getDocuments.mockResolvedValueOnce(page(['a'], ''))
    const { result } = renderHook(() => useDocumentsInfinite('ws1'), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(false)
  })

  it('stops when the token does not advance, instead of looping forever', async () => {
    // A server that echoes the same cursor must not produce an unbounded
    // fetch loop appending duplicate rows.
    getDocuments
      .mockResolvedValueOnce(page(['a'], 'SAME'))
      .mockResolvedValueOnce(page(['b'], 'SAME'))

    const { result } = renderHook(() => useDocumentsInfinite('ws1'), { wrapper })
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))

    result.current.fetchNextPage()
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2))
    await waitFor(() => expect(result.current.hasNextPage).toBe(false))
  })

  it('asks for the client\'s own error toast off only when told to, for every page', async () => {
    getDocuments.mockResolvedValueOnce(page(['a'], 'CURSOR1')).mockResolvedValueOnce(page(['b'], ''))
    const { result } = renderHook(() => useDocumentsInfinite('ws1', { folder_id: 'f1' }, true, undefined, { suppressErrorToast: true }), { wrapper })
    await waitFor(() => expect(result.current.hasNextPage).toBe(true))
    result.current.fetchNextPage()
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(getDocuments.mock.calls.map((c) => c[2])).toEqual([{ suppressErrorToast: true }, { suppressErrorToast: true }])
  })

  it('makes the same request as before when not told to: no third argument', async () => {
    getDocuments.mockResolvedValueOnce(page(['a'], ''))
    renderHook(() => useDocumentsInfinite('ws1', { folder_id: 'f1' }), { wrapper })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(1))
    expect(getDocuments.mock.calls[0]).toEqual(['ws1', { folder_id: 'f1' }])
  })

  it('does not fetch without a workspace id', () => {
    renderHook(() => useDocumentsInfinite(''), { wrapper })
    expect(getDocuments).not.toHaveBeenCalled()
  })
})

describe('useDocumentsInfinite: the previous list as placeholder (the 4th argument)', () => {
  type Params = Record<string, string>
  type Props = { ws: string; params: Params }

  /** One client for the hook's whole life (the file's `wrapper` makes a new one per render), a held second request. */
  function setup(keepPreviousWhen?: (previous: Params, next: Params) => boolean) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    getDocuments.mockImplementation(async (_ws: string, params: Params) => {
      if (params.sort_by === 'new') {
        await gate
        return page(['new'], '')
      }
      return page(['old'], 'T1')
    })
    const view = renderHook(
      ({ ws, params }: Props) => useDocumentsInfinite(ws, params, true, keepPreviousWhen),
      { wrapper: Wrapper, initialProps: { ws: 'ws1', params: { folder_id: 'f1', sort_by: 'old' } } as Props },
    )
    return { ...view, release }
  }
  const ids = (data: { pages: unknown[] } | undefined) => documentsFromPages(data?.pages).map((d) => (d as { id: string }).id)

  it('keeps the previous rows (as placeholder) while the new request is in flight, only when the predicate holds', async () => {
    const keep = vi.fn(() => true)
    const { result, rerender, release } = setup(keep)
    await waitFor(() => expect(ids(result.current.data)).toEqual(['old']))
    expect(result.current.isPlaceholderData).toBe(false)

    rerender({ ws: 'ws1', params: { folder_id: 'f1', sort_by: 'new' } })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(keep).toHaveBeenCalledWith({ folder_id: 'f1', sort_by: 'old' }, { folder_id: 'f1', sort_by: 'new' })
    expect(ids(result.current.data)).toEqual(['old'])
    expect(result.current.isPlaceholderData).toBe(true)
    // The old list's cursor is not the new one's: the placeholder has no next page.
    expect(result.current.hasNextPage).toBe(false)

    release()
    await waitFor(() => expect(ids(result.current.data)).toEqual(['new']))
    expect(result.current.isPlaceholderData).toBe(false)
  })

  it('shows nothing for the new request when the predicate says the two lists do not belong together', async () => {
    const { result, rerender, release } = setup(() => false)
    await waitFor(() => expect(ids(result.current.data)).toEqual(['old']))

    rerender({ ws: 'ws1', params: { folder_id: 'f2', sort_by: 'new' } })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(result.current.data).toBeUndefined()
    expect(result.current.isPlaceholderData).toBe(false)
    expect(result.current.isPending).toBe(true)
    release()
    await waitFor(() => expect(ids(result.current.data)).toEqual(['new']))
  })

  it('leaves no placeholder when the argument is omitted', async () => {
    const { result, rerender, release } = setup(undefined)
    await waitFor(() => expect(ids(result.current.data)).toEqual(['old']))

    rerender({ ws: 'ws1', params: { folder_id: 'f1', sort_by: 'new' } })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(result.current.data).toBeUndefined()
    expect(result.current.isPlaceholderData).toBe(false)
    release()
    await waitFor(() => expect(ids(result.current.data)).toEqual(['new']))
  })

  it('never carries rows over from another workspace, whatever the predicate says', async () => {
    const keep = vi.fn(() => true)
    const { result, rerender, release } = setup(keep)
    await waitFor(() => expect(ids(result.current.data)).toEqual(['old']))

    rerender({ ws: 'ws2', params: { folder_id: 'f1', sort_by: 'new' } })
    await waitFor(() => expect(getDocuments).toHaveBeenCalledTimes(2))
    expect(result.current.data).toBeUndefined()
    expect(result.current.isPlaceholderData).toBe(false)
    release()
    await waitFor(() => expect(ids(result.current.data)).toEqual(['new']))
  })
})

describe('documentsFromPages', () => {
  it('flattens pages in order', () => {
    const rows = documentsFromPages([page(['a', 'b'], 'x'), page(['c'], '')])
    expect(rows.map((r) => (r as { id: string }).id)).toEqual(['a', 'b', 'c'])
  })

  it('reads the legacy {items} shape too', () => {
    expect(documentsFromPages([{ items: [{ id: 'z' }] }])).toEqual([{ id: 'z' }])
  })

  it('is empty for undefined', () => {
    expect(documentsFromPages(undefined)).toEqual([])
  })
})
