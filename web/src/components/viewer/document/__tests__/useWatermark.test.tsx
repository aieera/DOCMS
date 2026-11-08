import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

vi.mock('@/api/watermark', () => ({ getWatermarkStatus: vi.fn() }))

import { getWatermarkStatus } from '@/api/watermark'
import { resolveCopy, useWatermark } from '../useWatermark'

const status = vi.mocked(getWatermarkStatus)

function wrapper(qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

beforeEach(() => {
  status.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

// Ports PdfPreviewSwitcher.fallback.test.tsx: the default copy is gated on the watermark status
// POSITIVELY (a rendition with pages), so an unknown or missing status falls back to the original.
describe('resolveCopy', () => {
  it('shows the original when there is no watermarked copy', () => {
    expect(resolveCopy(undefined, { status: 'none', pageCount: 0 })).toBe('original')
  })

  it('defaults to the watermarked copy once it is ready with pages', () => {
    expect(resolveCopy(undefined, { status: 'ready', pageCount: 3 })).toBe('watermarked')
  })

  it('does not call a ready status without pages watermarked', () => {
    expect(resolveCopy(undefined, { status: 'ready', pageCount: 0 })).toBe('original')
    expect(resolveCopy('watermarked', { status: 'ready', pageCount: 0 })).toBe('original')
  })

  it('falls back to the original when a requested watermarked copy failed or does not exist', () => {
    expect(resolveCopy('watermarked', { status: 'failed', pageCount: 0 })).toBe('original')
    expect(resolveCopy('watermarked', { status: 'none', pageCount: 0 })).toBe('original')
  })

  it('keeps the requested watermarked copy while it is processing, but does not default to it', () => {
    expect(resolveCopy('watermarked', { status: 'processing', pageCount: 0 })).toBe('watermarked')
    expect(resolveCopy(undefined, { status: 'processing', pageCount: 0 })).toBe('original')
  })

  it('honours an explicit request for the original', () => {
    expect(resolveCopy('original', { status: 'ready', pageCount: 3 })).toBe('original')
  })

  it('is null while the status is loading, whatever was requested', () => {
    expect(resolveCopy(undefined, { status: 'loading', pageCount: 0 })).toBeNull()
    expect(resolveCopy('original', { status: 'loading', pageCount: 0 })).toBeNull()
    expect(resolveCopy('watermarked', { status: 'loading', pageCount: 0 })).toBeNull()
  })
})

describe('useWatermark', () => {
  it('is loading first, then ready with the page count', async () => {
    status.mockResolvedValue({ status: 'ready', page_count: 3, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    expect(result.current).toEqual({ status: 'loading', pageCount: 0 })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', pageCount: 3 }))
    expect(status).toHaveBeenCalledWith('d1', 'v1')
  })

  it('treats ready without pages as none (the positive gate)', async () => {
    status.mockResolvedValue({ status: 'ready', page_count: 0, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('none'))
    expect(result.current.pageCount).toBe(0)
  })

  it('treats ready with a null page count as none', async () => {
    status.mockResolvedValue({ status: 'ready', page_count: null, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('none'))
  })

  it.each(['failed', 'none'] as const)('reports %s with no pages', async (s) => {
    status.mockResolvedValue({ status: s, page_count: 5, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current).toEqual({ status: s, pageCount: 0 }))
  })

  // QA: "the watermarked view shows no visible watermark". The server renders pages whether or not
  // a watermark is on; with it off they are unstamped, so "ready" did not mean there was a
  // watermarked copy, and a tenant with watermarks off was shown one by default.
  it('has no watermarked copy while the watermark is off, whatever the pages say', async () => {
    status.mockResolvedValue({ status: 'ready', page_count: 3, watermark_enabled: false })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current).toEqual({ status: 'none', pageCount: 0 }))
    expect(resolveCopy(undefined, result.current)).toBe('original')
    expect(resolveCopy('watermarked', result.current)).toBe('original')
  })

  it('does not wait for pages while the watermark is off', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status.mockResolvedValue({ status: 'processing', page_count: null, watermark_enabled: false })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('none'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000)
    })
    expect(status).toHaveBeenCalledTimes(1)
  })

  it('falls back to none when the status cannot be fetched, so the original shows', async () => {
    status.mockRejectedValue(new Error('500'))
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current).toEqual({ status: 'none', pageCount: 0 }))
  })

  // Security: the original must never replace a watermarked copy because of a transient error.
  it('keeps the last answer when a refetch fails, so the watermarked copy stays', async () => {
    status.mockResolvedValueOnce({ status: 'ready', page_count: 3, watermark_enabled: true })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper(qc) })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', pageCount: 3 }))

    status.mockRejectedValueOnce(new Error('network blip'))
    await act(async () => {
      await qc.refetchQueries({ queryKey: ['wm-status', 'd1', 'v1'] })
      // react-query tells its observers on a timer: let the hook see the failure before asserting.
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    const state = qc.getQueryState(['wm-status', 'd1', 'v1'])
    expect(state?.status).toBe('error') // the refetch really failed ...
    expect(state?.data).toBeDefined() // ... with the earlier answer still held
    expect(result.current).toEqual({ status: 'ready', pageCount: 3 })
    expect(resolveCopy('watermarked', result.current)).toBe('watermarked')
    expect(resolveCopy(undefined, result.current)).toBe('watermarked')
  })

  it('keeps a processing answer when its poll fails, and keeps polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status
      .mockResolvedValueOnce({ status: 'processing', page_count: null, watermark_enabled: true })
      .mockRejectedValueOnce(new Error('blip'))
      .mockResolvedValue({ status: 'ready', page_count: 2, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('processing'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100)
    })
    expect(status).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('processing')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100)
    })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', pageCount: 2 }))
  })

  it('is none and fetches nothing without a version', () => {
    const { result } = renderHook(() => useWatermark('d1'), { wrapper: wrapper() })
    expect(result.current).toEqual({ status: 'none', pageCount: 0 })
    expect(status).not.toHaveBeenCalled()
  })

  it('polls every 4 seconds while processing, and stops once ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    status
      .mockResolvedValueOnce({ status: 'processing', page_count: null, watermark_enabled: true })
      .mockResolvedValueOnce({ status: 'processing', page_count: null, watermark_enabled: true })
      .mockResolvedValue({ status: 'ready', page_count: 2, watermark_enabled: true })
    const { result } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('processing'))
    expect(status).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3900)
    })
    expect(status).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(status).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', pageCount: 2 }))
    expect(status).toHaveBeenCalledTimes(3)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000)
    })
    expect(status).toHaveBeenCalledTimes(3)
  })

  it('returns the same object while nothing changed', async () => {
    status.mockResolvedValue({ status: 'ready', page_count: 3, watermark_enabled: true })
    const { result, rerender } = renderHook(() => useWatermark('d1', 'v1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.status).toBe('ready'))
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })
})
