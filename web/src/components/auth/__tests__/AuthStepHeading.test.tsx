import { createRef } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Mail } from 'lucide-react'

import { AuthStepHeading } from '../AuthStepHeading'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<AuthStepHeading>', () => {
  it('is one h1 with the given id, in the .auth-title type, that code can focus', () => {
    render(<AuthStepHeading id="step-h1" title="Sign in to SeDoc" />)
    const h1 = screen.getByRole('heading', { level: 1, name: 'Sign in to SeDoc' })
    expect(screen.getAllByRole('heading')).toHaveLength(1)
    expect(h1).toHaveAttribute('id', 'step-h1')
    expect(h1).toHaveClass('auth-title')
    // Focusable from code, but not a tab stop.
    expect(h1).toHaveAttribute('tabindex', '-1')
    h1.focus()
    expect(h1).toHaveFocus()
  })

  it('shows the lead 6px under the heading in muted 14px text, and none when it is not given', () => {
    const { rerender } = render(<AuthStepHeading id="a" title="T" lead="Welcome back." />)
    expect(screen.getByText('Welcome back.')).toHaveClass('mt-1.5', 'text-sm', 'text-muted-foreground')
    rerender(<AuthStepHeading id="a" title="T" />)
    expect(screen.queryByText('Welcome back.')).toBeNull()
  })

  it('takes a node as the lead, so a step can isolate a tenant or an email inside it', () => {
    render(
      <AuthStepHeading
        id="a"
        title="T"
        lead={
          <>
            For <bdi dir="ltr">acme</bdi>.
          </>
        }
      />,
    )
    expect(screen.getByText('acme').tagName).toBe('BDI')
  })

  it('draws the 48px icon tile above the heading, hidden from readers, only when given', () => {
    const { container, rerender } = render(<AuthStepHeading id="a" title="T" />)
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull()
    rerender(<AuthStepHeading id="a" title="T" icon={<Mail data-testid="glyph" className="h-6 w-6" />} />)
    const tile = screen.getByTestId('glyph').parentElement as HTMLElement
    expect(tile).toHaveAttribute('aria-hidden', 'true')
    expect(tile).toHaveClass('h-12', 'w-12', 'rounded-xl', 'bg-muted')
    expect(tile.compareDocumentPosition(screen.getByRole('heading')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('hands its h1 to a caller that focuses it on entry', () => {
    const ref = createRef<HTMLHeadingElement>()
    render(<AuthStepHeading id="a" title="Check your email" headingRef={ref} />)
    expect(ref.current).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(
      inMode(<AuthStepHeading id="a" title="Sign in" lead="Welcome back." icon={<Mail className="h-6 w-6" />} />, mode),
    )
    await expectNoAxeViolations(container)
  })
})
