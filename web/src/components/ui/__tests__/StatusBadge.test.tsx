import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Lock } from 'lucide-react'

import { StatusBadge } from '@/components/ui/StatusBadge'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

function dotOf(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('span[aria-hidden="true"]')
}

describe('<StatusBadge>', () => {
  it('shows its text and an aria-hidden 6px dot in the tone colour', () => {
    const { container } = render(<StatusBadge tone="chart-2">Connected</StatusBadge>)
    expect(screen.getByText('Connected')).toBeVisible()
    const dot = dotOf(container)
    expect(dot).not.toBeNull()
    expect(dot).toHaveClass('h-1.5', 'w-1.5', 'rounded-full')
    expect(dot?.style.backgroundColor).toBe('var(--chart-2)')
  })

  it('draws the muted tone in --muted-foreground', () => {
    const { container } = render(<StatusBadge tone="muted">Idle</StatusBadge>)
    expect(dotOf(container)?.style.backgroundColor).toBe('var(--muted-foreground)')
  })

  it('is an outline badge', () => {
    render(<StatusBadge tone="chart-2">Connected</StatusBadge>)
    const root = screen.getByTestId('status-badge')
    expect(root.tagName).toBe('SPAN')
    expect(root).toHaveClass('border', 'text-foreground', 'h-[22px]')
  })

  it('size="sm" is the small badge', () => {
    render(<StatusBadge tone="muted" size="sm">Idle</StatusBadge>)
    expect(screen.getByTestId('status-badge')).toHaveClass('h-5', 'px-1.5', 'text-[11px]')
  })

  it('swaps the dot for a 12px tone-coloured icon when an icon is given', () => {
    const { container } = render(
      <StatusBadge tone="foreground" icon={Lock}>
        Legal hold
      </StatusBadge>,
    )
    expect(dotOf(container)).toBeNull()
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveClass('h-3', 'w-3')
    expect((svg as unknown as HTMLElement).style.color).toBe('var(--foreground)')
    expect(screen.getByText('Legal hold')).toBeVisible()
  })

  it('has no icon when none is given', () => {
    const { container } = render(<StatusBadge tone="chart-1">High</StatusBadge>)
    expect(container.querySelector('svg')).toBeNull()
  })

  it('takes className and a data-testid override', () => {
    render(
      <StatusBadge tone="chart-3" className="ms-2" data-testid="priority">
        Medium
      </StatusBadge>,
    )
    const root = screen.getByTestId('priority')
    expect(root).toHaveClass('ms-2')
    expect(screen.queryByTestId('status-badge')).toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <StatusBadge tone="chart-2">Connected</StatusBadge>
          <StatusBadge tone="muted" size="sm">Idle</StatusBadge>
          <StatusBadge tone="destructive">Failed</StatusBadge>
          <StatusBadge tone="foreground" icon={Lock}>Legal hold</StatusBadge>
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
