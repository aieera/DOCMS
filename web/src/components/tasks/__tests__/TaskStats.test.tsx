import { describe, it, expect } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import i18n from 'i18next'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { TaskStats } from '../TaskStats'

const stats = { dueToday: 3, overdue: 1, inProgress: 2, done: 10 }

describe('TaskStats', () => {
  it('shows the four counts under Due today, Overdue, In progress and Done', async () => {
    render(<TaskStats stats={stats} capped={false} isError={false} />)

    for (const [name, value] of [
      ['Due today', '3'],
      ['Overdue', '1'],
      ['In progress', '2'],
      ['Done', '10'],
    ]) {
      const card = screen.getByRole('group', { name: `${name}: ${value}` })
      // The numeral counts up; wait for it to settle on the real value.
      expect(await within(card).findByText(value, {}, { timeout: 2000 })).toBeInTheDocument()
      expect(within(card).getByText(name)).toBeInTheDocument()
    }
  })

  it('lays the cards out two across, four from 1100px, as compact cards with the spec tones', () => {
    render(<TaskStats stats={stats} capped={false} isError={false} />)
    expect(screen.getByTestId('task-stats')).toHaveClass(
      'grid', 'grid-cols-2', 'gap-4', 'min-[1100px]:grid-cols-4',
    )
    const dots = screen.getAllByTestId('kpi-dot').map((d) => d.style.backgroundColor)
    expect(dots).toEqual(['var(--foreground)', 'var(--destructive)', 'var(--chart-5)', 'var(--chart-2)'])
    // Compact density is the one-row card.
    for (const card of screen.getAllByRole('group')) expect(card).toHaveClass('flex-row', 'px-4', 'py-3.5')
  })

  it('puts the capped hint on Due today and Overdue only', () => {
    render(<TaskStats stats={stats} capped isError={false} />)
    const hints = screen.getAllByTestId('kpi-hint')
    expect(hints).toHaveLength(2)
    for (const hint of hints) expect(hint).toHaveTextContent('Based on the first 100 open tasks')
    expect(screen.getByRole('group', { name: 'Due today: 3, Based on the first 100 open tasks' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Overdue: 1, Based on the first 100 open tasks' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'In progress: 2' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Done: 10' })).toBeInTheDocument()
  })

  it('has no hint when the counts are complete', () => {
    render(<TaskStats stats={stats} capped={false} isError={false} />)
    expect(screen.queryAllByTestId('kpi-hint')).toHaveLength(0)
    expect(screen.queryByText(/first 100/)).not.toBeInTheDocument()
  })

  it('shows four skeletons and no zero while the stats are loading', () => {
    render(<TaskStats stats={undefined} capped={false} isError={false} />)
    expect(screen.getAllByTestId('kpi-skeleton')).toHaveLength(4)
    expect(screen.queryByTestId('kpi-failed')).not.toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('does not print the capped hint before the counts it describes have arrived', () => {
    render(<TaskStats stats={undefined} capped isError={false} />)
    expect(screen.getAllByTestId('kpi-skeleton')).toHaveLength(4)
    expect(screen.queryByText(/first 100/)).not.toBeInTheDocument()
  })

  it('shows four failed cards when the query failed, never a number or the capped hint', () => {
    render(<TaskStats stats={undefined} capped isError />)
    expect(screen.getAllByTestId('kpi-failed')).toHaveLength(4)
    expect(screen.queryByTestId('kpi-skeleton')).not.toBeInTheDocument()
    expect(screen.queryByText(/first 100/)).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Due today/ })).toHaveAccessibleName(/unavailable/i)
  })

  it('a failure wins over stale counts kept from an earlier fetch', () => {
    render(<TaskStats stats={stats} capped={false} isError />)
    expect(screen.getAllByTestId('kpi-failed')).toHaveLength(4)
    expect(screen.queryByText('10')).not.toBeInTheDocument()
  })

  it('reads in Arabic from the catalogue', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<TaskStats stats={stats} capped isError={false} />)
      expect(screen.getByRole('group', { name: 'مستحقة اليوم: 3, بناءً على أول 100 مهمة مفتوحة' })).toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'متأخرة: 1, بناءً على أول 100 مهمة مفتوحة' })).toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'قيد التنفيذ: 2' })).toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'منجزة: 10' })).toBeInTheDocument()
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it.each(AXE_MODES)('has no axe violations when ready (%s)', async (mode) => {
    const { container } = render(inMode(<TaskStats stats={stats} capped isError={false} />, mode))
    await expectNoAxeViolations(container)
  })
})
