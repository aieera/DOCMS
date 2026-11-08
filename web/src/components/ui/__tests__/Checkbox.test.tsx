import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Checkbox } from '@/components/ui/shadcn/checkbox'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<Checkbox>', () => {
  it('is a 16px, 4px-radius box on the outline surface with the xs shadow', () => {
    render(<Checkbox aria-label="Agree" />)
    const box = screen.getByRole('checkbox', { name: 'Agree' })
    expect(box).toHaveClass(
      'h-4',
      'w-4',
      'rounded-[4px]',
      'border',
      'border-input',
      'bg-outline-bg',
      'shadow-xs',
    )
    expect(box).not.toHaveClass('h-[18px]')
    expect(box).toHaveAttribute('aria-checked', 'false')
  })

  it('fills with the primary colour once checked or indeterminate', () => {
    render(<Checkbox aria-label="Agree" />)
    const box = screen.getByRole('checkbox', { name: 'Agree' })
    expect(box).toHaveClass(
      'data-[state=checked]:bg-primary',
      'data-[state=checked]:border-primary',
      'data-[state=checked]:text-primary-foreground',
      'data-[state=indeterminate]:bg-primary',
      'data-[state=indeterminate]:border-primary',
      'data-[state=indeterminate]:text-primary-foreground',
    )
  })

  it('toggles on Space and reports true to onCheckedChange', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(<Checkbox aria-label="Agree" onCheckedChange={onCheckedChange} />)
    const box = screen.getByRole('checkbox', { name: 'Agree' })
    await user.tab()
    expect(box).toHaveFocus()
    await user.keyboard(' ')
    expect(onCheckedChange).toHaveBeenCalledTimes(1)
    expect(onCheckedChange).toHaveBeenLastCalledWith(true)
    expect(box).toHaveAttribute('aria-checked', 'true')
    await user.keyboard(' ')
    expect(onCheckedChange).toHaveBeenLastCalledWith(false)
    expect(box).toHaveAttribute('aria-checked', 'false')
  })

  it('draws a check mark when checked, 12px at the default size', () => {
    const { container } = render(<Checkbox aria-label="Agree" checked />)
    const icon = container.querySelector('svg')
    expect(icon).toHaveClass('lucide-check', 'h-3', 'w-3')
  })

  it('checked="indeterminate" is aria-checked="mixed" and draws the Minus icon', () => {
    const { container } = render(<Checkbox aria-label="Some" checked="indeterminate" />)
    const box = screen.getByRole('checkbox', { name: 'Some' })
    expect(box).toHaveAttribute('aria-checked', 'mixed')
    expect(box).toHaveAttribute('data-state', 'indeterminate')
    const icon = container.querySelector('svg')
    expect(icon).toHaveClass('lucide-minus')
    expect(container.querySelector('.lucide-check')).toBeNull()
  })

  it('size="lg" is 18px with a 14px indicator', () => {
    const { container } = render(<Checkbox aria-label="Agree" size="lg" checked />)
    const box = screen.getByRole('checkbox', { name: 'Agree' })
    expect(box).toHaveClass('h-[18px]', 'w-[18px]')
    expect(box).not.toHaveClass('h-4')
    expect(container.querySelector('svg')).toHaveClass('h-3.5', 'w-3.5')
  })

  it('shows the shared focus halo and dims to 50% when disabled', () => {
    render(<Checkbox aria-label="Agree" disabled />)
    const box = screen.getByRole('checkbox', { name: 'Agree' })
    expect(box).toBeDisabled()
    expect(box).toHaveClass(
      'focus-visible:outline-none',
      'focus-visible:ring-1',
      'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none',
      'disabled:opacity-50',
    )
  })

  // QA #18: a table's 16px row checkbox was a target under 24px. `hitArea` makes the control itself
  // 24x24 (what a pointer hits and what a target-size check measures) with the same 16px box drawn
  // in its middle.
  describe('hitArea', () => {
    it('is a 24px control with the 16px box drawn inside it', () => {
      render(<Checkbox aria-label="Select row" hitArea />)
      const control = screen.getByRole('checkbox', { name: 'Select row' })
      expect(control).toHaveClass('size-6', 'grid', 'place-items-center')
      expect(control).not.toHaveClass('border', 'h-4')
      const box = control.firstElementChild as HTMLElement
      expect(box).toHaveAttribute('aria-hidden', 'true')
      expect(box).toHaveClass('h-4', 'w-4', 'rounded-[4px]', 'border', 'border-input', 'bg-outline-bg', 'shadow-xs')
    })

    it('fills the box, not the control, once checked; the focus halo is on the box', () => {
      render(<Checkbox aria-label="Select row" hitArea checked onCheckedChange={() => {}} />)
      const control = screen.getByRole('checkbox', { name: 'Select row' })
      expect(control).toHaveAttribute('aria-checked', 'true')
      const box = control.firstElementChild as HTMLElement
      expect(box).toHaveClass('group-data-[state=checked]/cb:bg-primary', 'group-focus-visible/cb:shadow-focus-halo')
      expect(box.querySelector('svg')).not.toBeNull()
    })

    it('toggles from a click anywhere on the control', async () => {
      const onCheckedChange = vi.fn()
      render(<Checkbox aria-label="Select row" hitArea onCheckedChange={onCheckedChange} />)
      await userEvent.click(screen.getByRole('checkbox', { name: 'Select row' }))
      expect(onCheckedChange).toHaveBeenCalledWith(true)
    })

    it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
      const { container } = render(inMode(<Checkbox aria-label="Select row" hitArea />, mode))
      await expectNoAxeViolations(container)
    })
  })

  it('accepts className and data-testid', () => {
    render(<Checkbox aria-label="Agree" className="mt-1" data-testid="agree-box" />)
    const box = screen.getByTestId('agree-box')
    expect(box).toHaveClass('mt-1', 'h-4')
  })

  it('renders a hidden form input carrying its name inside a form', () => {
    const { container } = render(
      <form>
        <Checkbox aria-label="Agree" name="agree" defaultChecked />
      </form>,
    )
    const hidden = container.querySelector<HTMLInputElement>('input[name="agree"]')
    expect(hidden).not.toBeNull()
    expect(hidden).toHaveAttribute('type', 'checkbox')
    expect(hidden?.checked).toBe(true)
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <Checkbox aria-label="Unchecked" />
          <Checkbox aria-label="Checked" checked onCheckedChange={() => {}} />
          <Checkbox aria-label="Some" checked="indeterminate" onCheckedChange={() => {}} />
          <Checkbox aria-label="Large" size="lg" />
          <Checkbox aria-label="Off" disabled />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
