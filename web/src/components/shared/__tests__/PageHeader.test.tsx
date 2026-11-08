import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Folder } from 'lucide-react'

import { PageLayoutContext } from '@/components/layout/page-layout'
import { PageHeader } from '@/components/shared/PageHeader'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

describe('<PageHeader>', () => {
  it('renders title and description', () => {
    render(<PageHeader title="Users" description="Manage members" />)
    expect(screen.getByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument()
    expect(screen.getByText('Manage members')).toBeInTheDocument()
  })

  it('renders action slot when provided', () => {
    render(<PageHeader title="X" actions={<button>Invite</button>} />)
    expect(screen.getByRole('button', { name: 'Invite' })).toBeInTheDocument()
  })

  it('omits the description paragraph when not provided', () => {
    const { container } = render(<PageHeader title="X" />)
    // Only the h1 should exist (no <p>).
    expect(container.querySelector('p')).toBeNull()
  })

  describe('page variant', () => {
    it('wears the page-title class on the h1 and wraps with the title block and actions at the ends', () => {
      const { container } = render(
        <PageHeader title="Users" actions={<button type="button">Invite</button>} />,
      )
      const h1 = screen.getByRole('heading', { level: 1, name: 'Users' })
      expect(h1).toHaveClass('page-title', 'text-foreground')
      expect(h1).toHaveAttribute('dir', 'auto')
      expect(container.firstElementChild).toHaveClass(
        'flex', 'flex-wrap', 'items-end', 'justify-between', 'gap-4',
      )
    })

    it('sets the lead 2px under the title, capped at 680px, with dir="auto"', () => {
      render(<PageHeader title="Users" description="Manage members" />)
      const lead = screen.getByText('Manage members')
      expect(lead).toHaveClass('mt-0.5', 'max-w-[680px]', 'text-sm', 'text-muted-foreground')
      expect(lead).toHaveAttribute('dir', 'auto')
    })

    it('lays the actions out as a wrapping row', () => {
      render(<PageHeader title="Users" actions={<button type="button">Invite</button>} />)
      expect(screen.getByRole('button', { name: 'Invite' }).parentElement).toHaveClass(
        'flex', 'flex-wrap', 'items-center', 'gap-2',
      )
    })

    it('puts titleAddon after the title, outside the heading, in a wrapping row', () => {
      render(<PageHeader title="Users" titleAddon={<span data-testid="addon">Beta</span>} />)
      const h1 = screen.getByRole('heading', { level: 1 })
      expect(h1).toHaveAccessibleName('Users')
      const addon = screen.getByTestId('addon')
      expect(h1).not.toContainElement(addon)
      expect(h1.nextElementSibling).toBe(addon)
      expect(h1.parentElement).toHaveClass('flex', 'flex-wrap', 'items-center', 'gap-2')
    })

    it('renders aside before the actions, in the same row', () => {
      render(
        <PageHeader
          title="Users"
          aside={<span data-testid="aside">AB</span>}
          actions={<button type="button">Invite</button>}
        />,
      )
      const aside = screen.getByTestId('aside')
      const invite = screen.getByRole('button', { name: 'Invite' })
      expect(aside.parentElement).toBe(invite.parentElement)
      expect(aside.compareDocumentPosition(invite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('renders aside even when there are no actions', () => {
      render(<PageHeader title="Users" aside={<span data-testid="aside">AB</span>} />)
      expect(screen.getByTestId('aside')).toBeInTheDocument()
    })
  })

  describe('rich variant (leading set)', () => {
    it('shows a 44px muted tile with a 20px icon, and centres the row', () => {
      const { container } = render(
        <PageHeader title="Contracts" leading={<Folder data-testid="lead-icon" />} />,
      )
      const tile = screen.getByTestId('lead-icon').parentElement!
      expect(tile).toHaveClass('h-11', 'w-11', 'rounded-[10px]', 'bg-muted', '[&_svg]:h-5', '[&_svg]:w-5')
      expect(tile.parentElement).toHaveClass('gap-3')
      expect(container.firstElementChild).toHaveClass('items-center')
      expect(container.firstElementChild).not.toHaveClass('items-end')
    })

    it('puts the title at 20/28 semibold, not the page-title size', () => {
      render(<PageHeader title="Contracts" leading={<Folder />} />)
      const h1 = screen.getByRole('heading', { level: 1, name: 'Contracts' })
      expect(h1).toHaveClass('text-xl', 'leading-7', 'font-semibold', 'tracking-[-0.025em]', 'rtl:tracking-normal')
      expect(h1).not.toHaveClass('page-title')
      expect(h1).toHaveAttribute('dir', 'auto')
    })

    it('keeps the tile left of the title block, with the lead under the title', () => {
      render(<PageHeader title="Contracts" description="All contracts" leading={<Folder data-testid="lead-icon" />} />)
      const tile = screen.getByTestId('lead-icon').parentElement!
      const h1 = screen.getByRole('heading', { level: 1 })
      expect(tile.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.getByText('All contracts').previousElementSibling).toBe(h1)
    })

    it('carries titleAddon, aside and actions together', () => {
      render(
        <PageHeader
          title="Contracts"
          leading={<Folder />}
          titleAddon={<span>Active</span>}
          aside={<span>People</span>}
          actions={<button type="button">Share</button>}
        />,
      )
      expect(screen.getByRole('heading', { level: 1 }).nextElementSibling).toHaveTextContent('Active')
      expect(screen.getByText('People').nextElementSibling).toBe(screen.getByRole('button', { name: 'Share' }))
    })
  })

  describe('margin', () => {
    it('adds mb-6 outside a PageLayout', () => {
      const { container } = render(<PageHeader title="Users" />)
      expect(container.firstElementChild).toHaveClass('mb-6')
    })

    it('drops it with noMargin', () => {
      const { container } = render(<PageHeader title="Users" noMargin />)
      expect(container.firstElementChild).not.toHaveClass('mb-6')
    })

    it('drops it inside a PageLayout', () => {
      const { container } = render(
        <PageLayoutContext.Provider value>
          <PageHeader title="Users" />
        </PageLayoutContext.Provider>,
      )
      expect(container.firstElementChild).not.toHaveClass('mb-6')
    })
  })

  describe('section variant', () => {
    it('stays an h2 at section scale with its own stacking and bottom margin', () => {
      const { container } = render(
        <PageHeader title="Members" variant="section" actions={<button type="button">Add</button>} />,
      )
      const h2 = screen.getByRole('heading', { level: 2, name: 'Members' })
      expect(h2).toHaveClass('text-lg', 'font-semibold', 'tracking-tight')
      expect(h2).not.toHaveClass('page-title')
      expect(container.firstElementChild).toHaveClass(
        'flex-col', 'gap-3', 'sm:flex-row', 'sm:items-start', 'sm:justify-between', 'mb-4',
      )
    })
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <PageHeader
          title="Contracts"
          description="Everything under contract."
          leading={<Folder aria-hidden="true" />}
          titleAddon={<span>Active</span>}
          aside={<span>4 people</span>}
          actions={<button type="button">Share</button>}
        />,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
