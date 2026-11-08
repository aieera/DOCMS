import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'

import type { Task } from '@/api/tasks'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'
import arCommon from '../../../../public/locales/ar/common.json'
import { TaskDue } from '../TaskDue'

// 27 Oct 2026, midday, local time. Only Date is faked, so Testing Library's
// own timers keep running.
const NOW = new Date(2026, 9, 27, 12, 0)
const at = (day: number, hour = 9, month = 9) => new Date(2026, month, day, hour, 0).toISOString()

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Review the lease',
    description: '',
    status: 'open',
    priority: 'normal',
    source: 'user',
    due_at: null,
    created_by: 'u1',
    created_at: at(1),
    updated_at: at(1),
    assignees: [],
    documents: [],
    ...over,
  }
}

const cell = () => screen.getByTestId('task-due')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TaskDue', () => {
  it('overdue: destructive and medium weight, with the alert icon and the "Overdue ·" words', () => {
    const { container } = render(<TaskDue task={task({ due_at: at(3) })} />)
    expect(cell()).toHaveTextContent('Overdue · Oct 3')
    expect(cell()).toHaveClass('text-destructive', 'font-medium')
    expect(cell()).toHaveAttribute('data-kind', 'overdue')
    // Lateness never rests on colour alone: a 14px icon (decorative) AND the words.
    const icon = container.querySelector('svg') as SVGElement
    expect(icon).not.toBeNull()
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(icon).toHaveClass('h-3.5', 'w-3.5')
  })

  it('can shrink inside a narrow cell: it never grows past its container and the text truncates', () => {
    render(<TaskDue task={task({ due_at: at(3) })} />)
    // A grid cell is 120px wide on the Tasks list; a long label ("Overdue · 26 Oct") must clip, not spill.
    expect(cell()).toHaveClass('min-w-0', 'max-w-full')
    expect(cell().querySelector('bdi')).toHaveClass('truncate')
  })

  it('takes extra classes for the row to place it', () => {
    render(<TaskDue task={task({ due_at: at(3) })} className="relative z-[1]" />)
    expect(cell()).toHaveClass('relative', 'z-[1]', 'min-w-0', 'max-w-full', 'text-destructive')
  })

  it('today: foreground at 600, no icon', () => {
    const { container } = render(<TaskDue task={task({ due_at: at(27, 9) })} />)
    expect(cell()).toHaveTextContent('Today')
    expect(cell()).toHaveClass('font-semibold', 'text-foreground')
    expect(cell()).not.toHaveClass('text-destructive')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('tomorrow: foreground at 500', () => {
    render(<TaskDue task={task({ due_at: at(28) })} />)
    expect(cell()).toHaveTextContent('Tomorrow')
    expect(cell()).toHaveClass('font-medium', 'text-foreground')
    expect(cell()).not.toHaveClass('font-semibold')
  })

  it('a later day is muted day and month', () => {
    const { container } = render(<TaskDue task={task({ due_at: at(3, 9, 10) })} />)
    expect(cell()).toHaveTextContent('Nov 3')
    expect(cell()).toHaveClass('text-muted-foreground')
    expect(cell()).not.toHaveClass('font-medium', 'font-semibold')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('done: muted "Done · Oct 3" from the completion day, no alert even when it was late', () => {
    const { container } = render(
      <TaskDue task={task({ status: 'done', due_at: at(1), completed_at: at(3) })} />,
    )
    expect(cell()).toHaveTextContent('Done · Oct 3')
    expect(cell()).toHaveClass('text-muted-foreground')
    expect(cell()).not.toHaveClass('text-destructive')
    expect(container.querySelector('svg')).toBeNull()
  })

  it('cancelled reads "Cancelled", muted', () => {
    render(<TaskDue task={task({ status: 'cancelled', due_at: at(1) })} />)
    expect(cell()).toHaveTextContent('Cancelled')
    expect(cell()).toHaveClass('text-muted-foreground')
  })

  it('no due date reads "No due date", muted', () => {
    render(<TaskDue task={task()} />)
    expect(cell()).toHaveTextContent('No due date')
    expect(cell()).toHaveClass('text-muted-foreground')
  })

  it('puts the text inside <bdi> so a mixed-direction date cannot reorder', () => {
    render(<TaskDue task={task({ due_at: at(3) })} />)
    const bdi = screen.getByText('Overdue · Oct 3')
    expect(bdi.tagName).toBe('BDI')
    expect(cell()).toContainElement(bdi)
  })

  it('re-renders its text when the language is switched', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    render(<TaskDue task={task({ due_at: at(3) })} />)
    expect(cell()).toHaveTextContent('Overdue · Oct 3')
    try {
      await act(async () => { await i18n.changeLanguage('ar') })
      expect(cell()).toHaveTextContent(/^متأخرة · /)
      expect(cell()).not.toHaveTextContent('Overdue')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
    expect(cell()).toHaveTextContent('Overdue · Oct 3')
  })

  it.each(AXE_MODES)('has no axe violations when overdue (%s)', async (mode) => {
    const { container } = render(inMode(<TaskDue task={task({ due_at: at(3) })} />, mode))
    await expectNoAxeViolations(container)
  })
})
