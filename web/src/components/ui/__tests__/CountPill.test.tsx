import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { CountPill } from '@/components/ui/CountPill'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<CountPill>', () => {
  it('inline: a 12px muted tabular figure, aria-hidden', () => {
    render(<CountPill count={4} />)
    const el = screen.getByTestId('count-pill')
    expect(el).toHaveTextContent('4')
    expect(el).toHaveAttribute('aria-hidden', 'true')
    expect(el).toHaveClass('text-xs', 'font-normal', 'tabular-nums', 'text-muted-foreground')
  })

  it('inline: groups thousands through formatNumber', () => {
    render(<CountPill count={1234} />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('1,234')
  })

  it('inline: ignores max', () => {
    render(<CountPill count={120} max={99} />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('120')
  })

  it('badge: the Badge count look, aria-hidden', () => {
    render(<CountPill count={7} variant="badge" />)
    const el = screen.getByTestId('count-pill')
    expect(el).toHaveTextContent('7')
    expect(el).toHaveAttribute('aria-hidden', 'true')
    expect(el).toHaveClass('h-[18px]', 'min-w-[18px]', 'rounded-full', 'bg-primary', 'text-[10px]', 'font-semibold', 'tabular-nums')
  })

  it('badge: caps at 99+ by default', () => {
    render(<CountPill count={120} variant="badge" />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('99+')
  })

  it('badge: shows the number itself up to and including max', () => {
    render(<CountPill count={99} variant="badge" />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('99')
    expect(screen.getByTestId('count-pill')).not.toHaveTextContent('99+')
  })

  it('badge: honours max', () => {
    render(<CountPill count={10} variant="badge" max={9} />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('9+')
  })

  it('badge: formats a large max through formatNumber', () => {
    render(<CountPill count={5000} variant="badge" max={999} />)
    expect(screen.getByTestId('count-pill')).toHaveTextContent('999+')
    render(<CountPill count={50000} variant="badge" max={1000} />)
    expect(screen.getAllByTestId('count-pill')[1]).toHaveTextContent('1,000+')
  })

  it('takes className and a data-testid override on both variants', () => {
    render(
      <>
        <CountPill count={1} className="ms-1" data-testid="a" />
        <CountPill count={2} variant="badge" className="ring-2" data-testid="b" />
      </>,
    )
    expect(screen.getByTestId('a')).toHaveClass('ms-1', 'tabular-nums')
    expect(screen.getByTestId('b')).toHaveClass('ring-2', 'bg-primary', 'tabular-nums')
    expect(screen.queryByTestId('count-pill')).toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <button type="button">
          Tasks <CountPill count={4} /> <CountPill count={120} variant="badge" />
        </button>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
