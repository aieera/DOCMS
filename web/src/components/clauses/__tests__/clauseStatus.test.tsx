import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import { toneVar } from '@/lib/tones'
import { CLAUSE_STATUSES, CLAUSE_STATUS_TONE, clauseStatusOf } from '../clauseStatus'
import { ClauseStatusBadge } from '../ClauseStatusBadge'
import arCommon from '../../../../public/locales/ar/common.json'

describe('clauseStatusOf', () => {
  it('is approved when approved_at is set, draft when it is null or absent', () => {
    expect(clauseStatusOf({ approved_at: '2026-10-01T09:00:00Z' })).toBe('approved')
    expect(clauseStatusOf({ approved_at: null })).toBe('draft')
    expect(clauseStatusOf({ approved_at: undefined })).toBe('draft')
    expect(clauseStatusOf({})).toBe('draft')
  })

  it('reads an empty approved_at as draft', () => {
    expect(clauseStatusOf({ approved_at: '' })).toBe('draft')
  })
})

describe('CLAUSE_STATUS_TONE', () => {
  it('maps approved to chart-2 and draft to muted, one entry per status', () => {
    expect(CLAUSE_STATUS_TONE).toEqual({ approved: 'chart-2', draft: 'muted' })
    expect([...CLAUSE_STATUSES].sort()).toEqual(Object.keys(CLAUSE_STATUS_TONE).sort())
  })
})

describe('<ClauseStatusBadge>', () => {
  it.each([
    ['approved', 'Approved'],
    ['draft', 'Draft'],
  ] as const)('shows the %s label', (status, label) => {
    render(<ClauseStatusBadge status={status} />)
    expect(screen.getByText(label)).toBeVisible()
    expect(screen.getByTestId('status-badge')).toHaveAttribute('data-state', status)
  })

  it.each(CLAUSE_STATUSES)('draws the %s dot in the tone from CLAUSE_STATUS_TONE', (status) => {
    const { container } = render(<ClauseStatusBadge status={status} />)
    const dot = container.querySelector<HTMLElement>('span[aria-hidden="true"]')
    expect(dot?.style.backgroundColor).toBe(toneVar(CLAUSE_STATUS_TONE[status]))
  })

  it('is the 22px badge by default and the 20px badge at size sm (jsdom cannot measure, so the sizing class stands in)', () => {
    const { rerender } = render(<ClauseStatusBadge status="draft" />)
    expect(screen.getByTestId('status-badge')).toHaveClass('h-[22px]')
    rerender(<ClauseStatusBadge status="draft" size="sm" />)
    expect(screen.getByTestId('status-badge')).toHaveClass('h-5')
  })

  describe('in Arabic', () => {
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('says «موافق عليه» for approved and «مسودة» for draft', async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
      const { rerender } = render(<ClauseStatusBadge status="approved" />)
      expect(screen.getByText('موافق عليه')).toBeVisible()
      rerender(<ClauseStatusBadge status="draft" />)
      expect(screen.getByText('مسودة')).toBeVisible()
    })
  })
})
