import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { Avatar, AvatarFallback, AvatarRoot, type AvatarSize } from '@/components/ui/shadcn/avatar'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

describe('<Avatar>', () => {
  it('size 22 is 22px with an 11px font', () => {
    const { container } = render(<Avatar name="Amal Haddad" size={22} />)
    expect(root(container)).toHaveClass('h-[22px]', 'w-[22px]', 'text-[11px]')
  })

  it('size "sm" is the 24px avatar', () => {
    const { container } = render(<Avatar name="Amal Haddad" size="sm" />)
    expect(root(container)).toHaveClass('h-6', 'w-6', 'text-[10px]')
  })

  it.each<[AvatarSize, string[]]>([
    [22, ['h-[22px]', 'w-[22px]', 'text-[11px]']],
    [24, ['h-6', 'w-6', 'text-[10px]']],
    [28, ['h-7', 'w-7', 'text-[11px]']],
    [30, ['h-[30px]', 'w-[30px]', 'text-[12px]']],
    [32, ['h-8', 'w-8', 'text-[12px]']],
    [36, ['h-9', 'w-9', 'text-[12px]']],
    [56, ['h-14', 'w-14', 'text-[20px]']],
    ['sm', ['h-6', 'w-6', 'text-[10px]']],
    ['md', ['h-8', 'w-8', 'text-[12px]']],
    ['lg', ['h-10', 'w-10', 'text-[14px]']],
  ])('size %s -> %j', (size, classes) => {
    const { container } = render(<Avatar name="Amal Haddad" size={size} />)
    expect(root(container)).toHaveClass(...classes)
  })

  it('is 32px (md) by default', () => {
    const { container } = render(<Avatar name="Amal Haddad" />)
    expect(root(container)).toHaveClass('h-8', 'w-8', 'text-[12px]')
  })

  it('is a round muted disc with semibold foreground initials', () => {
    const { container } = render(<Avatar name="Amal Haddad" />)
    expect(root(container)).toHaveClass('rounded-full', 'bg-muted', 'text-foreground', 'font-semibold')
    const initials = screen.getByText('AH')
    expect(initials).toHaveClass('text-foreground', 'font-semibold')
    expect(initials).not.toHaveClass('text-muted-foreground')
  })

  it('lets a caller size and font override the size classes (settings page: h-16 w-16 text-xl)', () => {
    const { container } = render(<Avatar name="Amal Haddad" className="h-16 w-16 text-xl" />)
    const el = root(container)
    expect(el).toHaveClass('h-16', 'w-16', 'text-xl')
    expect(el).not.toHaveClass('h-8')
    expect(el).not.toHaveClass('w-8')
    expect(el).not.toHaveClass('text-[12px]')
  })

  it('draws the initials of the first two words, Arabic-safe', () => {
    const { rerender } = render(<Avatar name="Mary Ann Lee" />)
    expect(screen.getByText('MA')).toBeInTheDocument()
    rerender(<Avatar name="محمد علي" />)
    expect(screen.getByText('مع')).toBeInTheDocument()
    rerender(<Avatar name="Émile zola" />)
    expect(screen.getByText('ÉZ')).toBeInTheDocument()
  })

  it('draws no initials (and does not crash) for an empty name', () => {
    const { container } = render(<Avatar name="" />)
    expect(root(container)).toHaveTextContent('')
  })

  it('is aria-hidden by default: the name sits beside it', () => {
    const { container } = render(<Avatar name="Amal Haddad" />)
    expect(root(container)).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('standalone carries the name as an image role and label', () => {
    render(<Avatar name="Amal Haddad" standalone />)
    const avatar = screen.getByRole('img', { name: 'Amal Haddad' })
    expect(avatar).not.toHaveAttribute('aria-hidden')
    expect(avatar).toHaveTextContent('AH')
  })

  it('standalone shows the name in a tooltip on focus-free hover', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    render(<Avatar name="Amal Haddad" standalone />)
    await userEvent.hover(screen.getByRole('img', { name: 'Amal Haddad' }))
    expect(await screen.findByRole('tooltip', { name: 'Amal Haddad' })).toBeInTheDocument()
  })

  it('AvatarRoot, AvatarFallback keep working directly with the new size scale', () => {
    const { container } = render(
      <AvatarRoot size={56}>
        <AvatarFallback>AH</AvatarFallback>
      </AvatarRoot>,
    )
    expect(root(container)).toHaveClass('h-14', 'w-14', 'text-[20px]', 'rounded-full')
    expect(screen.getByText('AH')).toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s (default and standalone)', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <p>
            <Avatar name="Amal Haddad" size="sm" /> Amal Haddad
          </p>
          <Avatar name="Layla Nasser" standalone size={36} />
          <Avatar name="محمد علي" standalone size={56} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
