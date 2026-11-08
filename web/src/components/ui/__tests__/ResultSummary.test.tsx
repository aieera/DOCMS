import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'

import { ResultSummary } from '@/components/ui/ResultSummary'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'

describe('<ResultSummary>', () => {
  it('puts the caller text in a polite live region', () => {
    render(
      <ResultSummary filtered={false} onClearFilters={() => {}}>
        4 workspaces · 6 documents
      </ResultSummary>,
    )
    const text = screen.getByText('4 workspaces · 6 documents')
    expect(text).toHaveAttribute('aria-live', 'polite')
    expect(text.tagName).toBe('SPAN')
  })

  it('is a muted 14px line with an 8px gap', () => {
    render(
      <ResultSummary filtered={false} onClearFilters={() => {}}>
        Showing 2 of 4
      </ResultSummary>,
    )
    expect(screen.getByTestId('result-summary')).toHaveClass(
      'flex', 'items-center', 'gap-2', 'text-sm', 'text-muted-foreground',
    )
  })

  it('offers Clear filters, behind a hidden dot, only while filtered', async () => {
    const user = userEvent.setup()
    const onClearFilters = vi.fn()
    const { rerender } = render(
      <ResultSummary filtered={false} onClearFilters={onClearFilters}>
        Showing 2 of 4
      </ResultSummary>,
    )
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
    expect(screen.queryByText('·')).toBeNull()

    rerender(
      <ResultSummary filtered onClearFilters={onClearFilters}>
        Showing 2 of 4
      </ResultSummary>,
    )
    const clear = screen.getByRole('button', { name: 'Clear filters' })
    expect(clear).toHaveAttribute('type', 'button')
    expect(clear).toHaveClass(
      'text-sm', 'font-medium', 'text-foreground', 'underline', 'underline-offset-4',
      'focus-visible:shadow-focus-halo',
    )
    expect(screen.getByText('·')).toHaveAttribute('aria-hidden', 'true')

    await user.click(clear)
    expect(onClearFilters).toHaveBeenCalledTimes(1)
  })

  it('keeps the dot and the button outside the live region', () => {
    render(
      <ResultSummary filtered onClearFilters={() => {}}>
        Showing 2 of 4
      </ResultSummary>,
    )
    const live = screen.getByText('Showing 2 of 4')
    expect(live).not.toContainElement(screen.getByRole('button', { name: 'Clear filters' }))
    expect(live).not.toContainElement(screen.getByText('·'))
  })

  it('size="sm" drops the line to 12px', () => {
    render(
      <ResultSummary filtered={false} onClearFilters={() => {}} size="sm">
        3 clauses
      </ResultSummary>,
    )
    const root = screen.getByTestId('result-summary')
    expect(root).toHaveClass('text-xs')
    expect(root).not.toHaveClass('text-sm')
  })

  it('placement="inline" keeps the line on one row at the toolbar end', () => {
    const { rerender } = render(
      <ResultSummary filtered={false} onClearFilters={() => {}} placement="inline">
        3 items
      </ResultSummary>,
    )
    expect(screen.getByTestId('result-summary')).toHaveClass('shrink-0', 'whitespace-nowrap')
    rerender(
      <ResultSummary filtered={false} onClearFilters={() => {}}>
        3 items
      </ResultSummary>,
    )
    expect(screen.getByTestId('result-summary')).not.toHaveClass('shrink-0')
    expect(screen.getByTestId('result-summary')).not.toHaveClass('whitespace-nowrap')
  })

  it('takes className and a data-testid override', () => {
    render(
      <ResultSummary filtered={false} onClearFilters={() => {}} className="ms-auto" data-testid="ws-summary">
        3 items
      </ResultSummary>,
    )
    expect(screen.getByTestId('ws-summary')).toHaveClass('ms-auto', 'flex')
    expect(screen.queryByTestId('result-summary')).toBeNull()
  })

  it('reads Clear filters in Arabic', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(
        <ResultSummary filtered onClearFilters={() => {}}>
          عرض 2 من 4
        </ResultSummary>,
      )
      expect(screen.getByRole('button', { name: 'مسح عوامل التصفية' })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <ResultSummary filtered onClearFilters={() => {}}>
          Showing 2 of 4
        </ResultSummary>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
