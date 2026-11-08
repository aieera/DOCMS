// The lifecycle card's figures go through lib/formatters (Latin digits, the UI language's grouping
// and compact word), not the browser's own locale: one slice's count in the legend and the total in
// the ring's hole.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { LibraryBreakdown } from '../LibraryBreakdown'
import * as metricsHook from '../useDashboardMetrics'
import arCommon from '../../../../public/locales/ar/common.json'

const metrics = {
  activity: [], fileTypes: [], fileTypesTotal: 0, contributors: [],
  lifecycle: [
    { key: 'active', label: 'Approved', value: 1234, share: 0.8 },
    { key: 'draft', label: 'Draft', value: 306, share: 0.2 },
  ],
  isLoading: false, isError: false, isUnavailable: false, refetch: vi.fn(),
}

function renderLifecycle() {
  vi.spyOn(metricsHook, 'useDashboardMetrics').mockReturnValue(metrics)
  render(<LibraryBreakdown />)
  const column = screen.getByRole('group', { name: /Lifecycle|دورة الحياة/ })
  return {
    legend: within(column).getAllByRole('listitem').map((li) => li.textContent),
    // The ring is the one image in the column: its text is the compact total.
    ring: within(column).getByRole('img').textContent,
  }
}

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await act(async () => { await i18n.changeLanguage('en') })
})

describe('Lifecycle card figures', () => {
  it('groups the legend counts and shortens the ring total in English', () => {
    const { legend, ring } = renderLifecycle()
    expect(legend).toEqual(['Approved1,234', 'Draft306'])
    expect(ring).toBe('1.5K')
  })

  it('follows the UI language, not the browser locale', async () => {
    await act(async () => { await i18n.changeLanguage('fr') })
    const { legend, ring } = renderLifecycle()
    expect(legend[0]).toMatch(/^Approved1\s234$/)
    expect(ring).toMatch(/^1,5/)
  })

  it('writes Latin digits in Arabic, even in a browser whose locale prints Arabic-Indic', async () => {
    const arabicIndic = new Intl.NumberFormat('ar-EG')
    vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (this: number) {
      return arabicIndic.format(this)
    })
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    const { legend, ring } = renderLifecycle()
    expect(legend.map((text) => text!.replace(/\D/g, ''))).toEqual(['1234', '306'])
    expect(`${legend.join('')}${ring}`).not.toMatch(/[\u0660-\u0669]/)
    expect(ring).toMatch(/^1\.5/)
  })
})
