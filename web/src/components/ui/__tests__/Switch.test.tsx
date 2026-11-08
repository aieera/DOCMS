import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Switch } from '@/components/ui/shadcn/switch'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<Switch>', () => {
  it('is a 34x20 pill track that is neutral off and primary on', () => {
    render(<Switch aria-label="Email" />)
    const track = screen.getByRole('switch', { name: 'Email' })
    expect(track).toHaveClass(
      'inline-flex',
      'h-5',
      'w-[34px]',
      'shrink-0',
      'items-center',
      'rounded-full',
      'p-0.5',
      'data-[state=unchecked]:bg-input',
      'data-[state=checked]:bg-primary',
    )
    expect(track).toHaveAttribute('aria-checked', 'false')
  })

  it('toggles aria-checked with Space and with Enter', async () => {
    const user = userEvent.setup()
    const onCheckedChange = vi.fn()
    render(<Switch aria-label="Email" onCheckedChange={onCheckedChange} />)
    const track = screen.getByRole('switch', { name: 'Email' })
    await user.tab()
    expect(track).toHaveFocus()
    await user.keyboard(' ')
    expect(track).toHaveAttribute('aria-checked', 'true')
    expect(onCheckedChange).toHaveBeenLastCalledWith(true)
    await user.keyboard('{Enter}')
    expect(track).toHaveAttribute('aria-checked', 'false')
    expect(onCheckedChange).toHaveBeenLastCalledWith(false)
  })

  it('has a 16px thumb that slides 14px, toward the start in RTL', () => {
    const { container } = render(<Switch aria-label="Email" />)
    const thumb = container.querySelector('[data-state]:not([role])') as HTMLElement
    expect(thumb).not.toBeNull()
    expect(thumb).toHaveClass(
      'h-4',
      'w-4',
      'rounded-full',
      'bg-background',
      'shadow-xs',
      'dark:bg-foreground',
      'dark:data-[state=checked]:bg-primary-foreground',
      'transition-transform',
      'data-[state=checked]:translate-x-3.5',
      'rtl:data-[state=checked]:-translate-x-3.5',
    )
  })

  it('shows the shared focus halo and dims to 50% when disabled', () => {
    render(<Switch aria-label="Email" disabled />)
    const track = screen.getByRole('switch', { name: 'Email' })
    expect(track).toBeDisabled()
    expect(track).toHaveClass(
      'focus-visible:outline-none',
      'focus-visible:ring-1',
      'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none',
      'disabled:opacity-50',
    )
  })

  it('accepts className and data-testid', () => {
    render(<Switch aria-label="Email" className="ms-2" data-testid="email-switch" />)
    expect(screen.getByTestId('email-switch')).toHaveClass('ms-2', 'h-5')
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <Switch aria-label="Off" />
          <Switch aria-label="On" checked onCheckedChange={() => {}} />
          <Switch aria-label="Disabled" disabled />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
