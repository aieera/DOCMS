import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import i18n from 'i18next'

import { useDashboardMetrics } from '../useDashboardMetrics'
import { search } from '@/api/search'
import arCommon from '../../../../public/locales/ar/common.json'

vi.mock('@/api/search', () => ({ search: vi.fn() }))

// The hook derives display labels (month names, lifecycle states, file types)
// through the i18n singleton inside a useMemo. The memo's only input is the
// react-query `facets` object, whose reference does not change when the UI
// language does, so a language switch on the dashboard used to leave the old
// language's labels in place until a remount.
const FACETS = {
  created_at: [{ value: '2026-03-01T00:00:00.000Z', count: 4 }],
  lifecycle_state: [{ value: 'draft', count: 4 }],
  doc_type: [{ value: 'text/plain', count: 4 }],
  author: [{ value: 'amal', count: 4 }],
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

describe('useDashboardMetrics language', () => {
  beforeEach(() => {
    // Only Date is faked, so react-query's timers still run; March 2026 is the
    // last month of the 12-month window.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-15T00:00:00.000Z') })
    vi.mocked(search).mockResolvedValue({ total_count: 4, results: [], facets: FACETS } as never)
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.mocked(search).mockReset()
    await act(async () => { await i18n.changeLanguage('en') })
  })

  it('relabels months, lifecycle states and file types when the language changes, without a refetch', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    const { result } = renderHook(() => useDashboardMetrics(), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const latest = () => result.current.activity[result.current.activity.length - 1]
    expect(latest().label).toBe('Mar')
    expect(result.current.lifecycle[0].label).toBe('Draft')
    expect(result.current.fileTypes[0].label).toBe('Text')

    await act(async () => { await i18n.changeLanguage('ar') })
    expect(latest().label).toBe('مارس')
    expect(result.current.lifecycle[0].label).toBe(arCommon.lifecycle.draft)
    expect(result.current.fileTypes[0].label).toBe(arCommon.mime.text)

    await act(async () => { await i18n.changeLanguage('en') })
    expect(latest().label).toBe('Mar')

    // Same facets object throughout: the labels followed the language, not new data.
    expect(search).toHaveBeenCalledTimes(1)
  })
})
