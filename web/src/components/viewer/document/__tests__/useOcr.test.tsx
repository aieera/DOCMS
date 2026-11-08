import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

const sonner = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { loading: vi.fn(), success: vi.fn(), error: vi.fn() })
  return { toast }
})
vi.mock('sonner', () => ({ toast: sonner.toast }))
vi.mock('@/api/ocr', () => ({ getOCR: vi.fn() }))

import { getOCR, type OCRResult } from '@/api/ocr'
import type { Entity } from '@/api/ner'
import { countLayoutBoxes, entitiesForPage, findOcrPage, ocrWaitKind, useOcr } from '../useOcr'
import { renderInViewer, type RenderInViewerOptions } from './viewerTestUtils'

const get = vi.mocked(getOCR)

function result(status: OCRResult['status'], total = 0): OCRResult {
  return { status, pages: [], total_pages: total, avg_confidence: 0 }
}

function setup(versionId: string | null = 'v1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(({ version }: { version: string | null }) => useOcr('d1', version ?? undefined), {
    wrapper,
    initialProps: { version: versionId },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useOcr', () => {
  it('reads the version once and does not poll a finished result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValue(result('completed', 2))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('completed'))
    expect(get).toHaveBeenCalledWith('d1', 'v1')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('does not ask without a version', () => {
    setup(null)
    expect(get).not.toHaveBeenCalled()
  })

  it('polls every 5 seconds while the work is pending or running, and stops once it completes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('pending')).mockResolvedValueOnce(result('running')).mockResolvedValue(result('completed', 3))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('pending'))
    expect(get).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_900)
    })
    expect(get).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    await waitFor(() => expect(r.current.data?.status).toBe('running'))
    expect(get).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    await waitFor(() => expect(r.current.data?.status).toBe('completed'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    expect(get).toHaveBeenCalledTimes(3)
  })

  it('toasts the changes it sees under the version id, and says nothing about the first reading', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('pending')).mockResolvedValueOnce(result('running')).mockResolvedValue(result('completed', 3))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('pending'))
    // The first reading is the baseline, not a change.
    expect(sonner.toast).not.toHaveBeenCalled()
    expect(sonner.toast.loading).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    await waitFor(() => expect(sonner.toast.loading).toHaveBeenCalledTimes(1))
    expect(sonner.toast.loading).toHaveBeenCalledWith('OCR processing — first run downloads models (~5 min)', {
      id: 'ocr-v1',
      duration: 10000,
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    await waitFor(() => expect(sonner.toast.success).toHaveBeenCalledTimes(1))
    expect(sonner.toast.success).toHaveBeenCalledWith('OCR completed — 3 pages extracted', { id: 'ocr-v1' })
  })

  // Outside a viewer there is no one to act for: the toast states the failure and points at nothing.
  it('toasts a failure under the same id', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('running')).mockResolvedValue(result('failed'))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('running'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    await waitFor(() => expect(sonner.toast.error).toHaveBeenCalledTimes(1))
    expect(sonner.toast.error).toHaveBeenCalledWith('OCR failed — no text was extracted', { id: 'ocr-v1' })
  })
})

// The server's re-run gate: owner, admin or compliance officer, with edit, outside a legal hold. The
// failure toast tells only them to try again; it reads who that is from the viewer it is in.
describe('useOcr, the failure toast inside the viewer', () => {
  function Probe() {
    useOcr('d1', 'v1')
    return null
  }
  async function failWhileShown(opts: RenderInViewerOptions) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('running')).mockResolvedValue(result('failed'))
    renderInViewer(<Probe />, opts)
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100)
    })
    await waitFor(() => expect(sonner.toast.error).toHaveBeenCalledTimes(1))
  }

  it('tells a compliance officer with edit to try again', async () => {
    await failWhileShown({ role: 'compliance_officer' })
    expect(sonner.toast.error).toHaveBeenCalledWith('OCR failed — try re-running it', { id: 'ocr-v1' })
  })

  it.each([
    ['a member with edit', { role: 'member' }],
    ['an admin without edit', { role: 'admin', doc: { permissions: { can_edit: false } } }],
    ['an admin under a legal hold', { role: 'admin', doc: { lifecycle_state: 'legal_hold' } }],
  ] as const)('only states the failure to whoever cannot re-run (%s)', async (_, who) => {
    await failWhileShown(who)
    expect(sonner.toast.error).toHaveBeenCalledWith('OCR failed — no text was extracted', { id: 'ocr-v1' })
  })
})

describe('useOcr, toasts', () => {
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  it('toasts a re-queue with its icon, under the version id', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('running')).mockResolvedValue(result('pending'))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('running'))
    await tick(5_100)
    await waitFor(() => expect(sonner.toast).toHaveBeenCalledTimes(1))
    expect(sonner.toast).toHaveBeenCalledWith('OCR queued — waiting for the worker', { id: 'ocr-v1', icon: '⏳' })
  })

  it('says only "OCR completed" when the result does not count its pages', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('running')).mockResolvedValue(result('completed', 0))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('running'))
    await tick(5_100)
    await waitFor(() => expect(sonner.toast.success).toHaveBeenCalledTimes(1))
    expect(sonner.toast.success).toHaveBeenCalledWith('OCR completed', { id: 'ocr-v1' })
  })

  it('says nothing when an unknown status becomes pending, and goes on to toast what follows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockResolvedValueOnce(result('unknown')).mockResolvedValueOnce(result('pending')).mockResolvedValue(result('running'))
    const { result: r } = setup()
    await waitFor(() => expect(r.current.data?.status).toBe('unknown'))
    await act(async () => {
      await r.current.refetch()
    })
    await waitFor(() => expect(r.current.data?.status).toBe('pending'))
    expect(sonner.toast).not.toHaveBeenCalled()
    // A pending result is polled: the next reading is a change worth a toast.
    await tick(5_100)
    await waitFor(() => expect(sonner.toast.loading).toHaveBeenCalledTimes(1))
  })

  it('starts again from a new baseline when the version changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    get.mockImplementation(async (_doc, version) => result(version === 'v1' ? 'running' : 'completed', 4))
    const { result: r, rerender } = setup('v1')
    await waitFor(() => expect(r.current.data?.status).toBe('running'))
    rerender({ version: 'v2' })
    await waitFor(() => expect(r.current.data?.status).toBe('completed'))
    // running -> completed would toast if the old version's reading were the baseline.
    expect(sonner.toast.success).not.toHaveBeenCalled()
    expect(sonner.toast.loading).not.toHaveBeenCalled()
  })
})

describe('countLayoutBoxes', () => {
  const page = (bounding_boxes: unknown) => ({ bounding_boxes }) as never
  it('counts the bare array and the {lines} wrapper, and ignores the rest', () => {
    expect(countLayoutBoxes([page([{}, {}]), page({ lines: [{}, {}, {}] }), page(null), page({}), page('x')])).toBe(5)
    expect(countLayoutBoxes([])).toBe(0)
  })
})

describe('entitiesForPage', () => {
  const entity = (start_offset: number, end_offset: number): Entity =>
    ({ id: `${start_offset}`, entity_type: 'PERSON', entity_value: 'x', start_offset, end_offset, confidence: 1, is_pii: false, source: 'spacy', detected_at: '' })
  const pages = [{ text_content: 'Alpha' }, { text_content: 'Bravo text' }]

  it('re-bases the entities of one page onto that page, past the two-character page separator', () => {
    // "Alpha\n\nBravo text": page 2 starts at 7.
    const all = [entity(0, 5), entity(7, 12), entity(13, 17)]
    expect(entitiesForPage(all, pages, 0).map((e) => [e.start_offset, e.end_offset])).toEqual([[0, 5]])
    expect(entitiesForPage(all, pages, 1).map((e) => [e.start_offset, e.end_offset])).toEqual([[0, 5], [6, 10]])
  })

  it('drops an entity that straddles a page boundary', () => {
    expect(entitiesForPage([entity(3, 9)], pages, 0)).toEqual([])
    expect(entitiesForPage([entity(3, 9)], pages, 1)).toEqual([])
  })
})

describe('ocrWaitKind', () => {
  const NOW = Date.parse('2026-11-03T12:00:00Z')
  const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

  it('is stuck when it has been running for over 30 minutes', () => {
    expect(ocrWaitKind('running', ago(31), null, NOW)).toBe('stuck')
    expect(ocrWaitKind('running', ago(30), null, NOW)).toBeNull()
    // Over 30 minutes is meant exactly: no whole-minute rounding.
    expect(ocrWaitKind('running', ago(30.1), null, NOW)).toBe('stuck')
    expect(ocrWaitKind('running', ago(29.9), null, NOW)).toBeNull()
    expect(ocrWaitKind('pending', ago(90), null, NOW)).toBeNull()
  })

  it('does not know how long it has been when the upload time is absent', () => {
    expect(ocrWaitKind('running', undefined, null, NOW)).toBeNull()
  })

  it('shows a re-queue for 60 seconds after a re-run, even on a long-running document', () => {
    expect(ocrWaitKind('running', ago(90), NOW - 59_000, NOW)).toBe('queued')
    expect(ocrWaitKind('pending', ago(1), NOW - 5_000, NOW)).toBe('queued')
    expect(ocrWaitKind('running', ago(90), NOW - 61_000, NOW)).toBe('stuck')
    expect(ocrWaitKind('failed', ago(1), NOW - 5_000, NOW)).toBeNull()
  })
})

describe('findOcrPage', () => {
  const pages = [
    { page_number: 1, text_content: 'one' },
    { page_number: 3, text_content: 'three', corrected_text: 'THREE' },
    { page_number: 4, text_content: '', corrected_text: null },
  ] as never[]

  it('looks the page up by its number, not its place', () => {
    expect(findOcrPage(pages, 3)).toMatchObject({ index: 1, text: 'THREE' })
    expect(findOcrPage(pages, 1)).toMatchObject({ index: 0, text: 'one' })
  })

  it('has no text for a page OCR did not read, or read as empty', () => {
    expect(findOcrPage(pages, 2)).toEqual({ index: -1, ocrPage: undefined, text: '' })
    expect(findOcrPage(pages, 4).text).toBe('')
  })
})
