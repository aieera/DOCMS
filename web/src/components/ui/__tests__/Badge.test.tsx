import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { Badge } from '@/components/ui/shadcn/badge'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<Badge>', () => {
  it('is a 22px, 6px-radius, 8px-padded span with a 12px medium label', () => {
    render(<Badge>Label</Badge>)
    const el = screen.getByText('Label')
    expect(el.tagName).toBe('SPAN')
    expect(el).toHaveClass(
      'inline-flex',
      'h-[22px]',
      'items-center',
      'gap-1.5',
      'whitespace-nowrap',
      'rounded-sm',
      'px-2',
      'text-xs',
      'font-medium',
    )
  })

  it('eases its colour change over 150ms and drops the motion for reduced-motion users', () => {
    render(<Badge>Label</Badge>)
    expect(screen.getByText('Label')).toHaveClass('transition-colors', 'duration-150', 'motion-reduce:transition-none')
  })

  it('size="sm" is 20px high with 6px padding and an 11px label', () => {
    render(<Badge size="sm">Small</Badge>)
    const el = screen.getByText('Small')
    expect(el).toHaveClass('h-5', 'px-1.5', 'text-[11px]')
    expect(el).not.toHaveClass('h-[22px]')
    expect(el).not.toHaveClass('px-2')
  })

  it('size="md" is the default look', () => {
    render(<Badge size="md">Medium</Badge>)
    expect(screen.getByText('Medium')).toHaveClass('h-[22px]', 'px-2', 'text-xs')
  })

  it('variant="count" is an 18px pill with a 10px semibold label', () => {
    render(<Badge variant="count">4</Badge>)
    const el = screen.getByText('4')
    expect(el).toHaveClass(
      'h-[18px]',
      'min-w-[18px]',
      'justify-center',
      'rounded-full',
      'bg-primary',
      'px-1',
      'text-[10px]',
      'leading-[14px]',
      'font-semibold',
      'text-primary-foreground',
    )
    expect(el).not.toHaveClass('h-[22px]')
    expect(el).not.toHaveClass('rounded-sm')
  })

  it('keeps the legacy lifecycle colours (active is still text-success)', () => {
    render(<Badge variant="active">Active</Badge>)
    expect(screen.getByText('Active')).toHaveClass('text-success')
  })

  it('keeps the canonical variants', () => {
    render(
      <>
        <Badge variant="secondary">Sec</Badge>
        <Badge variant="outline">Out</Badge>
        <Badge variant="default">Cur</Badge>
      </>,
    )
    expect(screen.getByText('Sec')).toHaveClass('bg-secondary')
    expect(screen.getByText('Out')).toHaveClass('border', 'text-foreground')
    expect(screen.getByText('Cur')).toHaveClass('bg-primary', 'text-primary-foreground')
  })

  it('forwards className, data-testid and other attributes', () => {
    render(
      <Badge className="ms-2" data-testid="b" title="hint">
        X
      </Badge>,
    )
    const el = screen.getByTestId('b')
    expect(el).toHaveClass('ms-2', 'h-[22px]')
    expect(el).toHaveAttribute('title', 'hint')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <Badge>Default</Badge>
          <Badge variant="secondary" size="sm">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="active">Active</Badge>
          <Badge variant="in_review">In review</Badge>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
