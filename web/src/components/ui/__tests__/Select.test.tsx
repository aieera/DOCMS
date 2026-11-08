import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

function Demo({ open }: { open?: boolean }) {
  return (
    <Select defaultValue="b" defaultOpen={open}>
      <SelectTrigger aria-label="Fruit">
        <SelectValue placeholder="Pick one" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="a">Apple</SelectItem>
        <SelectItem value="b">Banana</SelectItem>
      </SelectContent>
    </Select>
  )
}

describe('Select restyle', () => {
  it('trigger is a 36px, 6px-radius control on the outline surface with the xs shadow', () => {
    render(<Demo />)
    const trigger = screen.getByRole('combobox', { name: 'Fruit' })
    expect(trigger).toHaveClass(
      'h-9',
      'rounded-md',
      'border',
      'border-input',
      'bg-outline-bg',
      'px-3',
      'text-sm',
      'shadow-xs',
    )
    expect(trigger).not.toHaveClass('bg-muted')
    expect(trigger).not.toHaveClass('shadow-neu-inset')
    expect(trigger).not.toHaveClass('rounded-lg')
    expect(trigger).not.toHaveClass('h-10')
  })

  // jsdom has no layout, so the class is the behaviour (PF-32). The trigger never wraps, so a
  // line clamp cut a long value (an Arabic "all jurisdictions" in a half-width filter) mid-letter,
  // with no ellipsis: the value is truncated with one instead.
  it('cuts a long value with an ellipsis rather than mid-letter', () => {
    render(<Demo />)
    expect(screen.getByRole('combobox', { name: 'Fruit' })).toHaveClass('[&>span]:truncate')
  })

  it('trigger uses the shared focus halo and dims to 50% only when disabled', () => {
    render(<Demo />)
    const trigger = screen.getByRole('combobox', { name: 'Fruit' })
    expect(trigger).toHaveClass(
      'focus-visible:outline-none',
      'focus-visible:ring-1',
      'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none',
      'disabled:opacity-50',
    )
  })

  it('chevron is 14px, muted, and not dimmed with opacity-50', () => {
    render(<Demo />)
    const trigger = screen.getByRole('combobox', { name: 'Fruit' })
    const chevron = trigger.querySelector('svg')
    expect(chevron).toHaveClass('lucide-chevron-down', 'h-3.5', 'w-3.5', 'text-muted-foreground')
    expect(chevron).not.toHaveClass('opacity-50')
  })

  it('a caller className (the ghost trigger) still overrides the surface', () => {
    render(
      <Select defaultValue="a">
        <SelectTrigger aria-label="Ghost" className="border-0 bg-transparent shadow-none">
          <SelectValue />
        </SelectTrigger>
      </Select>,
    )
    const trigger = screen.getByRole('combobox', { name: 'Ghost' })
    expect(trigger).toHaveClass('border-0', 'bg-transparent', 'shadow-none')
    expect(trigger).not.toHaveClass('shadow-xs')
    expect(trigger).not.toHaveClass('bg-outline-bg')
  })

  it('opens a 10px-radius popover panel with 4px padding and a medium shadow', async () => {
    const user = userEvent.setup()
    render(<Demo />)
    await user.click(screen.getByRole('combobox', { name: 'Fruit' }))
    const listbox = await screen.findByRole('listbox')
    expect(listbox).toHaveClass('rounded-[10px]', 'border', 'bg-popover', 'shadow-md')
    expect(listbox).not.toHaveClass('rounded-2xl')
    expect(listbox).not.toHaveClass('shadow-lg')
  })

  it('items are 32px rows with a 6px radius and the check at the inline end', async () => {
    const user = userEvent.setup()
    render(<Demo />)
    await user.click(screen.getByRole('combobox', { name: 'Fruit' }))
    const banana = await screen.findByRole('option', { name: 'Banana' })
    expect(banana).toHaveClass('min-h-8', 'py-1.5', 'rounded-[6px]', 'ps-2', 'pe-8', 'text-sm')
    expect(banana).not.toHaveClass('h-8')
    expect(banana).not.toHaveClass('rounded-sm')
    const indicatorSlot = banana.querySelector('.lucide-check')?.parentElement?.parentElement
    expect(indicatorSlot).toHaveClass('end-2')
  })

  // QA 2026-11-07, first click swallowed. Radix Select keeps its layer (and so
  // `body { pointer-events: none }`) until the content unmounts, and its Presence waits for an exit
  // animation: with one, the press after a pick lands on <html>. jsdom runs no animation, so the
  // press itself is asserted in a browser (e2e/73-select-then-click.spec.ts); this pins the cause.
  it('has no exit animation, so a pick gives the page back at once', async () => {
    const user = userEvent.setup()
    render(<Demo />)
    await user.click(screen.getByRole('combobox', { name: 'Fruit' }))
    expect((await screen.findByRole('listbox')).className).not.toMatch(/data-\[state=closed\]/)
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(inMode(<Demo />, mode))
    await expectNoAxeViolations(container)
  })
})
