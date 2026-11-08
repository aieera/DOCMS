import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Plus } from 'lucide-react'

import {
  CardGrid,
  CreateTile,
  interactiveCard,
  stretchedTarget,
} from '@/components/ui/CardGrid'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children, to, ...rest }: { children?: React.ReactNode; to?: string } & Record<string, unknown>) =>
    <a href={to} {...rest}>{children}</a>,
}))

describe('<CardGrid>', () => {
  it('defaults to a single column that becomes auto-fill 300px tracks at the shell breakpoint, gap 16', () => {
    render(<CardGrid><div>one</div></CardGrid>)
    const grid = screen.getByTestId('card-grid')
    expect(grid).toHaveClass(
      'grid', 'grid-cols-1', 'shell:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]', 'gap-4',
    )
  })

  it('min={280} gap={12} switch to 280px tracks and gap-3', () => {
    render(<CardGrid min={280} gap={12}><div>one</div></CardGrid>)
    const grid = screen.getByTestId('card-grid')
    expect(grid).toHaveClass('shell:grid-cols-[repeat(auto-fill,minmax(280px,1fr))]', 'gap-3')
    expect(grid).not.toHaveClass('gap-4')
    expect(grid).not.toHaveClass('shell:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]')
  })

  it('takes a className and a data-testid override', () => {
    render(<CardGrid className="mt-2" data-testid="ws-grid"><div>one</div></CardGrid>)
    expect(screen.getByTestId('ws-grid')).toHaveClass('grid', 'mt-2')
    expect(screen.queryByTestId('card-grid')).not.toBeInTheDocument()
  })

  it('a card using interactiveCard + a stretchedTarget title link: the link covers the card', () => {
    render(
      <CardGrid>
        <article data-testid="card" className={interactiveCard}>
          <a href="/workspaces/1" className={stretchedTarget}>Contracts</a>
        </article>
      </CardGrid>,
    )
    expect(screen.getByTestId('card')).toHaveClass(
      'relative', 'duration-150', 'hover:border-foreground/[.22]', 'hover:shadow-md',
      'motion-reduce:transition-none',
    )
    expect(screen.getByRole('link', { name: 'Contracts' })).toHaveClass(
      'after:absolute', 'after:inset-0', 'after:rounded-[var(--card-radius,14px)]',
      'focus-visible:outline-none', 'focus-visible:after:ring-1', 'focus-visible:after:ring-ring',
      'focus-visible:after:shadow-focus-halo',
    )
  })

  it('the exported class strings are exactly the contract', () => {
    expect(interactiveCard).toBe(
      'relative transition-[border-color,box-shadow] duration-150 hover:border-foreground/[.22] hover:shadow-md motion-reduce:transition-none',
    )
    expect(stretchedTarget).toBe(
      "after:absolute after:inset-0 after:rounded-[var(--card-radius,14px)] after:content-[''] focus-visible:outline-none focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:shadow-focus-halo",
    )
  })

  it('a card with another radius sets --card-radius and the overlay follows it', () => {
    // jsdom cannot resolve ::after, so this pins the contract: the radius comes
    // from a custom property (which inherits through the tree), not rounded-[inherit]
    // (which would inherit from the link, radius 0, not from the card).
    render(
      <article data-testid="card" className={`${interactiveCard} rounded-[12px] [--card-radius:12px]`}>
        <a href="/x" className={stretchedTarget}>Card</a>
      </article>,
    )
    expect(screen.getByTestId('card')).toHaveClass('relative', '[--card-radius:12px]')
    const link = screen.getByRole('link', { name: 'Card' })
    expect(link).toHaveClass('after:rounded-[var(--card-radius,14px)]')
    expect(link).not.toHaveClass('after:rounded-[inherit]')
  })

  it('stretchedTarget works on a <button> too', () => {
    render(
      <div className={interactiveCard}>
        <button type="button" className={stretchedTarget}>Open drawer</button>
      </div>,
    )
    expect(screen.getByRole('button', { name: 'Open drawer' })).toHaveClass('after:absolute', 'after:inset-0')
  })
})

describe('<CreateTile>', () => {
  it('with onClick it is a button named by its title, described by its description', async () => {
    const onClick = vi.fn()
    render(<CreateTile icon={Plus} title="New workspace" description="Group documents" onClick={onClick} />)
    const tile = screen.getByRole('button', { name: 'New workspace' })
    expect(tile).toHaveAttribute('type', 'button')
    expect(tile).toHaveAccessibleDescription('Group documents')
    expect(tile).toHaveAttribute('data-testid', 'create-tile')
    await userEvent.click(tile)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('wears the dashed frame, centred layout and hover treatment', () => {
    render(<CreateTile icon={Plus} title="New workspace" onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'New workspace' })).toHaveClass(
      'flex', 'flex-col', 'items-center', 'justify-center', 'gap-3', 'rounded-[14px]',
      'border', 'border-dashed', 'border-border', 'p-5', 'text-center',
      'hover:bg-accent', 'hover:border-foreground/25',
      'focus-visible:outline-none', 'focus-visible:ring-1', 'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo',
    )
  })

  it('draws a 40px icon tile and a 14px / 12px text pair', () => {
    render(<CreateTile icon={Plus} title="New workspace" description="Group documents" onClick={() => {}} />)
    const tile = screen.getByRole('button', { name: 'New workspace' })
    const iconTile = tile.querySelector('svg')?.parentElement
    expect(iconTile).toHaveClass(
      'h-10', 'w-10', 'rounded-[10px]', 'border', 'bg-outline-bg', 'shadow-xs',
    )
    expect(screen.getByText('New workspace')).toHaveClass('text-sm', 'font-medium')
    expect(screen.getByText('Group documents')).toHaveClass('text-xs', 'text-muted-foreground')
  })

  it('has no description element or aria-describedby without a description', () => {
    render(<CreateTile icon={Plus} title="New workspace" onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'New workspace' })).not.toHaveAttribute('aria-describedby')
  })

  it('minHeight defaults to 196px and is overridable', () => {
    const { rerender } = render(<CreateTile icon={Plus} title="New workspace" onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'New workspace' }).style.minHeight).toBe('196px')
    rerender(<CreateTile icon={Plus} title="New workspace" minHeight={214} onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'New workspace' }).style.minHeight).toBe('214px')
  })

  it('with `to` it is a router link, not a button', () => {
    render(<CreateTile icon={Plus} title="Open workspaces" description="See them all" to="/workspaces" />)
    const link = screen.getByRole('link', { name: 'Open workspaces' })
    expect(link).toHaveAttribute('href', '/workspaces')
    expect(link).toHaveAccessibleDescription('See them all')
    expect(link).toHaveClass('rounded-[14px]', 'border-dashed')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('two tiles on one page keep their descriptions apart', () => {
    render(
      <>
        <CreateTile icon={Plus} title="First" description="One" onClick={() => {}} />
        <CreateTile icon={Plus} title="Second" description="Two" onClick={() => {}} />
      </>,
    )
    expect(screen.getByRole('button', { name: 'First' })).toHaveAccessibleDescription('One')
    expect(screen.getByRole('button', { name: 'Second' })).toHaveAccessibleDescription('Two')
  })

  it('takes a className and a data-testid override on its root', () => {
    render(
      <CreateTile icon={Plus} title="New" className="w-full" data-testid="new-workspace-tile" onClick={() => {}} />,
    )
    const tile = screen.getByTestId('new-workspace-tile')
    expect(tile).toHaveClass('w-full', 'border-dashed')
    expect(screen.queryByTestId('create-tile')).not.toBeInTheDocument()
  })

  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <CardGrid>
          <article className={interactiveCard}>
            <h3>
              <a href="/workspaces/1" className={stretchedTarget}>Contracts</a>
            </h3>
          </article>
          <CreateTile icon={Plus} title="New workspace" description="Group documents" onClick={() => {}} />
          <CreateTile icon={Plus} title="Browse workspaces" to="/workspaces" />
        </CardGrid>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
