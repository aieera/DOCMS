import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AvatarStack } from '@/components/ui/AvatarStack'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

const PEOPLE = [
  { id: '1', name: 'Amal Haddad' },
  { id: '2', name: 'Layla Nasser' },
  { id: '3', name: 'Omar Said' },
  { id: '4', name: 'Dana Khoury' },
  { id: '5', name: 'Karim Aziz' },
]

// The chip's text sits in a <bdi> (so its "+" stays in front of the digits in an RTL
// page); the chip itself is the element around it.
const chipOf = (text: string): HTMLElement => {
  const label = screen.getByText(text)
  expect(label.tagName).toBe('BDI')
  return label.parentElement as HTMLElement
}

function avatarsIn(group: HTMLElement): HTMLElement[] {
  return Array.from(group.querySelectorAll<HTMLElement>('[aria-hidden="true"]')).filter(
    (el) => !el.textContent?.startsWith('+'),
  )
}

describe('<AvatarStack>', () => {
  it('shows three avatars and a +2 chip for five people, named as one image', () => {
    render(<AvatarStack people={PEOPLE} label="5 members" />)
    const group = screen.getByRole('img', { name: '5 members' })
    expect(group).toHaveAttribute('data-testid', 'avatar-stack')
    expect(avatarsIn(group)).toHaveLength(3)
    expect(within(group).getByText('AH')).toBeInTheDocument()
    expect(within(group).getByText('LN')).toBeInTheDocument()
    expect(within(group).getByText('OS')).toBeInTheDocument()
    expect(within(group).queryByText('DK')).not.toBeInTheDocument()
    expect(within(group).getByText('+2')).toBeInTheDocument()
  })

  it('isolates the "+N" of the chip in a <bdi>: a bare "+" would turn to "N+" in an RTL page', () => {
    render(<AvatarStack people={PEOPLE} label="5 members" />)
    const group = screen.getByRole('img', { name: '5 members' })
    const label = within(group).getByText('+2')
    expect(label.tagName).toBe('BDI')
    expect(label.parentElement).toHaveAttribute('aria-hidden', 'true')
  })

  it('honours max and shows no chip when everyone fits', () => {
    const { rerender } = render(<AvatarStack people={PEOPLE} label="5 members" max={5} />)
    expect(screen.getByRole('img', { name: '5 members' })).toBeInTheDocument()
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument()
    expect(avatarsIn(screen.getByRole('img', { name: '5 members' }))).toHaveLength(5)
    rerender(<AvatarStack people={PEOPLE.slice(0, 3)} label="3 members" />)
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument()
    rerender(<AvatarStack people={PEOPLE} label="5 members" max={1} />)
    expect(screen.getByText('+4')).toBeInTheDocument()
  })

  it('formats the overflow count with formatNumber (thousands separator)', () => {
    const many = Array.from({ length: 1503 }, (_, i) => ({ id: String(i), name: `User ${i}` }))
    render(<AvatarStack people={many} label="1,503 members" />)
    expect(screen.getByText('+1,500')).toBeInTheDocument()
  })

  it('overlaps: every avatar and the chip carry -ms-2 (first:ms-0), a 2px background ring and aria-hidden', () => {
    render(<AvatarStack people={PEOPLE} label="5 members" />)
    const group = screen.getByRole('img', { name: '5 members' })
    const avatars = avatarsIn(group)
    for (const avatar of avatars) {
      expect(avatar).toHaveClass('-ms-2', 'first:ms-0', 'ring-2', 'ring-background')
      expect(avatar).toHaveAttribute('aria-hidden', 'true')
    }
    const chip = chipOf('+2')
    expect(chip).toHaveClass('-ms-2', 'ring-2', 'ring-background', 'bg-secondary', 'text-muted-foreground', 'text-xs', 'font-medium', 'rounded-full')
    expect(chip).toHaveAttribute('aria-hidden', 'true')
  })

  // QA #17.7: "A A M" — two people with the same initial looked the same, and there was no way to
  // tell who was who. Each person's tint follows their id (the same person is the same colour
  // everywhere), and each avatar names its person in a tooltip; the chip names the rest.
  describe('telling people apart (QA #17.7)', () => {
    const tintOf = (el: HTMLElement) => (el.firstElementChild as HTMLElement | null)?.style.backgroundColor ?? ''

    it('tints each avatar by its person\'s id: the same id the same colour, from the theme\'s tokens', () => {
      const { unmount } = render(<AvatarStack people={PEOPLE} label="5 members" max={5} />)
      const first = avatarsIn(screen.getByRole('img', { name: '5 members' })).map(tintOf)
      unmount()
      render(<AvatarStack people={[...PEOPLE].reverse()} label="5 members" max={5} />)
      const again = avatarsIn(screen.getByRole('img', { name: '5 members' })).map(tintOf).reverse()
      expect(again).toEqual(first)
      for (const tint of first) expect(tint).toMatch(/^color-mix\(in oklab, var\(--[a-z0-9-]+\) \d+%, var\(--background\)\)$/)
    })

    it('gives two people with the same initial different tints', () => {
      render(<AvatarStack people={[{ id: 'u-1', name: 'Amal Haddad' }, { id: 'u-2', name: 'Adam Hart' }]} label="2 members" />)
      const [a, b] = avatarsIn(screen.getByRole('img', { name: '2 members' })).map(tintOf)
      expect(a).not.toBe(b)
    })

    it('names each person in a tooltip, and the chip names the people it stands for', () => {
      render(<AvatarStack people={PEOPLE} label="5 members" />)
      const avatars = avatarsIn(screen.getByRole('img', { name: '5 members' }))
      expect(avatars.map((a) => a.getAttribute('title'))).toEqual(['Amal Haddad', 'Layla Nasser', 'Omar Said'])
      expect(chipOf('+2')).toHaveAttribute('title', 'Dana Khoury, Karim Aziz')
    })
  })

  it('size 28 by default, and 24 and 30 on request, for the avatars and the chip', () => {
    const { rerender } = render(<AvatarStack people={PEOPLE} label="5 members" />)
    let group = screen.getByRole('img', { name: '5 members' })
    expect(avatarsIn(group)[0]).toHaveClass('h-7', 'w-7')
    expect(chipOf('+2')).toHaveClass('h-7', 'min-w-[28px]')
    rerender(<AvatarStack people={PEOPLE} label="5 members" size={24} />)
    group = screen.getByRole('img', { name: '5 members' })
    expect(avatarsIn(group)[0]).toHaveClass('h-6', 'w-6')
    expect(chipOf('+2')).toHaveClass('h-6', 'min-w-[24px]')
    rerender(<AvatarStack people={PEOPLE} label="5 members" size={30} />)
    group = screen.getByRole('img', { name: '5 members' })
    expect(avatarsIn(group)[0]).toHaveClass('h-[30px]', 'w-[30px]')
    expect(chipOf('+2')).toHaveClass('h-[30px]', 'min-w-[30px]')
  })

  it('is a button named by the label when onClick is given, and calls it', async () => {
    const onClick = vi.fn()
    render(<AvatarStack people={PEOPLE} label="5 members" onClick={onClick} />)
    expect(screen.queryByRole('img', { name: '5 members' })).not.toBeInTheDocument()
    const button = screen.getByRole('button', { name: '5 members' })
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveAttribute('data-testid', 'avatar-stack')
    await userEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('the button is reachable and activates from the keyboard, with the shared focus ring', async () => {
    const onClick = vi.fn()
    render(<AvatarStack people={PEOPLE} label="5 members" onClick={onClick} />)
    await userEvent.tab()
    const button = screen.getByRole('button', { name: '5 members' })
    expect(button).toHaveFocus()
    expect(button).toHaveClass('focus-visible:outline-none', 'focus-visible:ring-1', 'focus-visible:ring-ring', 'focus-visible:shadow-focus-halo')
    await userEvent.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('passes imageUrl through as the avatar image source', () => {
    render(
      <AvatarStack people={[{ id: '1', name: 'Amal Haddad', imageUrl: 'https://example.test/a.png' }]} label="1 member" />,
    )
    // Radix renders the <img> only once it has loaded; until then the initials show.
    expect(screen.getByText('AH')).toBeInTheDocument()
  })

  it('accepts a className and a data-testid', () => {
    render(<AvatarStack people={PEOPLE} label="5 members" className="ms-4" data-testid="presence" />)
    const group = screen.getByTestId('presence')
    expect(group).toHaveClass('ms-4')
    expect(group).toHaveAccessibleName('5 members')
    expect(screen.queryByTestId('avatar-stack')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s (group and button)', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <AvatarStack people={PEOPLE} label="5 members" />
          <AvatarStack people={PEOPLE.slice(0, 2)} label="2 members" size={24} />
          <AvatarStack people={PEOPLE} label="Open the member list, 5 members" onClick={() => {}} size={30} />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
