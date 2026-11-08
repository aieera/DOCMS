import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileText, Shield } from 'lucide-react'

import { SubNav, type SubNavItem } from '@/components/ui/SubNav'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// The mock keeps `search` visible as data so a test can see what reached the
// router (a plain object spread onto <a> would stringify and warn), and, like
// the router, handles the click itself so jsdom never tries to navigate.
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    search,
    onClick,
    ...rest
  }: {
    children?: React.ReactNode
    to?: string
    search?: unknown
    onClick?: (e: React.MouseEvent) => void
  } & Record<string, unknown>) => (
    <a
      href={to}
      data-search={search === undefined ? undefined : JSON.stringify(search)}
      onClick={(e) => {
        onClick?.(e)
        e.preventDefault()
      }}
      {...rest}
    >
      {children}
    </a>
  ),
}))

const SECTIONS: SubNavItem[] = [
  { id: 'profile', label: 'Profile', to: '/settings', search: { section: 'profile' } },
  { id: 'security', label: 'Security', to: '/settings', search: { section: 'security' } },
  { id: 'notifications', label: 'Notifications', to: '/settings', search: { section: 'notifications' } },
]

const FILTERS: SubNavItem[] = [
  { id: 'all', label: 'All clauses' },
  { id: 'contracts', label: 'Contracts' },
  { id: 'policies', label: 'Policies' },
]

describe('<SubNav> links mode', () => {
  it('is a named navigation of links; only the value item is aria-current="page"', () => {
    render(<SubNav aria-label="Settings sections" mode="links" items={SECTIONS} value="security" />)
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(nav).toHaveAttribute('data-testid', 'subnav')
    expect(within(nav).getAllByRole('link')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Notifications' })).not.toHaveAttribute('aria-current')
  })

  it('hands each link its `to` and `search`', () => {
    render(<SubNav aria-label="Settings sections" mode="links" items={SECTIONS} value="profile" />)
    const link = screen.getByRole('link', { name: 'Security' })
    expect(link).toHaveAttribute('href', '/settings')
    expect(JSON.parse(link.getAttribute('data-search') ?? 'null')).toEqual({ section: 'security' })
  })

  it('value={null} marks no link current', () => {
    render(<SubNav aria-label="Settings sections" mode="links" items={SECTIONS} value={null} />)
    for (const link of screen.getAllByRole('link')) expect(link).not.toHaveAttribute('aria-current')
  })

  it('an item without `to` is a plain span, not a link; current only when it is the value', () => {
    const items: SubNavItem[] = [
      { id: 'profile', label: 'Profile', to: '/settings' },
      { id: 'soon', label: 'Billing (soon)', testId: 'soon-item' },
    ]
    const { rerender } = render(
      <SubNav aria-label="Sections" mode="links" items={items} value="profile" />,
    )
    const soon = screen.getByTestId('soon-item')
    expect(soon.tagName).toBe('SPAN')
    expect(soon).toHaveTextContent('Billing (soon)')
    expect(soon).not.toHaveAttribute('aria-current')
    expect(soon).not.toHaveAttribute('href')
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Billing (soon)' })).not.toBeInTheDocument()
    // It keeps the item look, so the list reads as one column.
    expect(soon).toHaveClass('flex', 'h-9', 'px-2.5', 'gap-2.5', 'rounded-md', 'text-sm')
    // ...but nothing that suggests it can be clicked or focused.
    expect(soon.className).not.toMatch(/hover:/)
    expect(soon.className).not.toMatch(/focus-visible:/)
    // A link keeps focus styling (even selected).
    expect(screen.getByRole('link', { name: 'Profile' }).className).toMatch(/focus-visible:/)

    rerender(<SubNav aria-label="Sections" mode="links" items={items} value="soon" />)
    expect(screen.getByTestId('soon-item')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByTestId('soon-item')).toHaveClass('bg-accent', 'font-medium')
    expect(screen.getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current')
    // The idle link is the one that reacts to hover; the selected span still does not.
    expect(screen.getByRole('link', { name: 'Profile' }).className).toMatch(/hover:bg-accent/)
    expect(screen.getByTestId('soon-item').className).not.toMatch(/hover:/)
  })

  it('a span item does not react to clicks', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav
        aria-label="Sections"
        mode="links"
        value="profile"
        onValueChange={onValueChange}
        items={[
          { id: 'profile', label: 'Profile', to: '/settings' },
          { id: 'soon', label: 'Billing (soon)' },
        ]}
      />,
    )
    await user.click(screen.getByText('Billing (soon)'))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('clicking another link reports its id; clicking the current one does not', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav
        aria-label="Settings sections"
        mode="links"
        items={SECTIONS}
        value="profile"
        onValueChange={onValueChange}
      />,
    )
    await user.click(screen.getByRole('link', { name: 'Profile' }))
    expect(onValueChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('link', { name: 'Security' }))
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('security')
  })
})

describe('<SubNav> filter mode', () => {
  it('is a named group of buttons; the value item is pressed', () => {
    render(<SubNav aria-label="Clause filters" mode="filter" items={FILTERS} value="contracts" />)
    const group = screen.getByRole('group', { name: 'Clause filters' })
    expect(group.tagName).toBe('DIV')
    expect(within(group).getAllByRole('button')).toHaveLength(3)
    const contracts = screen.getByRole('button', { name: 'Contracts' })
    expect(contracts).toHaveAttribute('type', 'button')
    expect(contracts).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Policies' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  it('clicking an item calls onValueChange with its id; clicking the pressed one does not', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav
        aria-label="Clause filters"
        mode="filter"
        items={FILTERS}
        value="all"
        onValueChange={onValueChange}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'All clauses' }))
    expect(onValueChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Contracts' }))
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('contracts')
  })

  it('value={null} presses nothing', () => {
    render(<SubNav aria-label="Clause filters" mode="filter" items={FILTERS} value={null} />)
    for (const b of screen.getAllByRole('button')) expect(b).toHaveAttribute('aria-pressed', 'false')
  })

  it('works without onValueChange', async () => {
    const user = userEvent.setup()
    render(<SubNav aria-label="Clause filters" mode="filter" items={FILTERS} value="all" />)
    await user.click(screen.getByRole('button', { name: 'Policies' }))
    expect(screen.getByRole('button', { name: 'Policies' })).toBeInTheDocument()
  })
})

describe('<SubNav> items', () => {
  it('md and sm heights; padding, gap, radius and size are shared', () => {
    const { rerender } = render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" />)
    const md = screen.getByRole('button', { name: 'Contracts' })
    expect(md).toHaveClass('h-9', 'px-2.5', 'gap-2.5', 'rounded-md', 'text-sm')
    rerender(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" size="sm" />)
    const sm = screen.getByRole('button', { name: 'Contracts' })
    expect(sm).toHaveClass('h-[34px]', 'px-2.5', 'gap-2.5', 'rounded-md', 'text-sm')
    expect(sm).not.toHaveClass('h-9')
  })

  it('idleTone="muted": idle muted 500; selected foreground on the accent fill', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" idleTone="muted" />)
    const idle = screen.getByRole('button', { name: 'Contracts' })
    expect(idle).toHaveClass('text-muted-foreground', 'font-medium', 'hover:bg-accent', 'hover:text-foreground')
    expect(idle).not.toHaveClass('bg-accent')
    const selected = screen.getByRole('button', { name: 'All clauses' })
    expect(selected).toHaveClass('bg-accent', 'text-foreground', 'font-medium')
    expect(selected).not.toHaveClass('text-muted-foreground')
  })

  it('idleTone="foreground": idle foreground 400; selected 500 on the accent fill', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" idleTone="foreground" />)
    const idle = screen.getByRole('button', { name: 'Contracts' })
    expect(idle).toHaveClass('text-foreground', 'font-normal', 'hover:bg-accent', 'hover:text-foreground')
    expect(idle).not.toHaveClass('text-muted-foreground', 'font-medium', 'bg-accent')
    const selected = screen.getByRole('button', { name: 'All clauses' })
    expect(selected).toHaveClass('bg-accent', 'text-foreground', 'font-medium')
    expect(selected).not.toHaveClass('font-normal')
  })

  it('every item wears the focus halo and a colour transition', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" />)
    expect(screen.getByRole('button', { name: 'Contracts' })).toHaveClass(
      'focus-visible:outline-none', 'focus-visible:ring-1', 'focus-visible:ring-ring',
      'focus-visible:shadow-focus-halo', 'transition-colors', 'duration-150', 'motion-reduce:transition-none',
    )
  })

  it('a count renders as an inline pill; the item is named "Label, count" and the pill is aria-hidden', () => {
    render(
      <SubNav
        aria-label="Filters"
        mode="filter"
        value="all"
        items={[
          { id: 'all', label: 'All clauses' },
          { id: 'contracts', label: 'Contracts', count: 4 },
          { id: 'policies', label: 'Policies', count: 1234 },
        ]}
      />,
    )
    const contracts = screen.getByRole('button', { name: 'Contracts, 4' })
    const pill = within(contracts).getByTestId('count-pill')
    expect(pill).toHaveTextContent('4')
    expect(pill).toHaveAttribute('aria-hidden', 'true')
    // The pill sits at the end of the item, after the label.
    expect(contracts.lastElementChild).toBe(pill)
    expect(screen.getByRole('button', { name: 'Policies, 1,234' })).toBeInTheDocument()
    // An item without a count keeps its plain label as its name.
    expect(screen.getByRole('button', { name: 'All clauses' })).not.toHaveAttribute('aria-label')
  })

  it('a count of 0 still shows and still names the item', () => {
    render(
      <SubNav
        aria-label="Filters"
        mode="filter"
        value={null}
        items={[{ id: 'empty', label: 'Empty', count: 0 }]}
      />,
    )
    expect(screen.getByRole('button', { name: 'Empty, 0' })).toBeInTheDocument()
  })

  it('a link with a count is named the same way', () => {
    render(
      <SubNav
        aria-label="Sections"
        mode="links"
        value="a"
        items={[{ id: 'a', label: 'Inbox', count: 7, to: '/inbox' }]}
      />,
    )
    expect(screen.getByRole('link', { name: 'Inbox, 7' })).toHaveAttribute('aria-current', 'page')
  })

  it('an icon renders decoratively before the label', () => {
    render(
      <SubNav
        aria-label="Filters"
        mode="filter"
        value="all"
        items={[{ id: 'all', label: 'Clauses', icon: FileText }]}
      />,
    )
    const item = screen.getByRole('button', { name: 'Clauses' })
    const icon = item.querySelector('svg')
    expect(icon).not.toBeNull()
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(icon).toHaveClass('h-4', 'w-4', 'shrink-0')
    expect(item.firstElementChild).toBe(icon)
  })

  it('an avatar makes the item 40px tall and stays out of the name', () => {
    render(
      <SubNav
        aria-label="People"
        mode="filter"
        value={null}
        items={[
          { id: 'amal', label: 'Amal Haddad', avatar: <span data-testid="av">AH</span> },
          { id: 'plain', label: 'Plain' },
        ]}
      />,
    )
    const amal = screen.getByRole('button', { name: 'Amal Haddad' })
    expect(amal).toHaveClass('h-10')
    expect(amal).not.toHaveClass('h-9')
    expect(within(amal).getByTestId('av').parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('button', { name: 'Plain' })).toHaveClass('h-9')
  })

  it('a description is a second line, wired by aria-describedby, and is not part of the name', () => {
    render(
      <SubNav
        aria-label="Conversations"
        mode="filter"
        value={null}
        items={[{ id: 'c1', label: 'Contracts', description: 'Master agreements' }]}
      />,
    )
    const item = screen.getByRole('button', { name: 'Contracts' })
    expect(item).toHaveAccessibleDescription('Master agreements')
    expect(item).toHaveClass('py-2')
    expect(item).not.toHaveClass('h-9')
    const description = screen.getByText('Master agreements')
    expect(description).toHaveClass('text-xs', 'text-muted-foreground')
    expect(description).toHaveAttribute('id', item.getAttribute('aria-describedby') ?? 'missing')
    // The label is the 14/20 medium line above it.
    expect(screen.getByText('Contracts')).toHaveClass('text-sm', 'font-medium', 'leading-5', 'truncate')
  })

  it('a description and a count together: the name is label + count only', () => {
    render(
      <SubNav
        aria-label="Conversations"
        mode="filter"
        value={null}
        items={[{ id: 'c1', label: 'Contracts', count: 3, description: 'Master agreements' }]}
      />,
    )
    const item = screen.getByRole('button', { name: 'Contracts, 3' })
    expect(item).toHaveAccessibleDescription('Master agreements')
  })

  it('a label is one truncated line and keeps its full text in title', () => {
    const long = 'Master services agreement with the Northern Region Logistics Consortium (2026 renewal)'
    render(
      <SubNav aria-label="Filters" mode="filter" value={null} items={[{ id: 'long', label: long }]} />,
    )
    const label = screen.getByText(long)
    expect(label).toHaveAttribute('title', long)
    expect(label).toHaveClass('truncate', 'min-w-0')
  })

  it('testId overrides the item data-testid; the default is subnav-item-<id>', () => {
    render(
      <SubNav
        aria-label="Conversations"
        mode="filter"
        value={null}
        items={[
          { id: 'conv-1', label: 'First', testId: 'ask-conv-1' },
          { id: 'conv-2', label: 'Second' },
        ]}
      />,
    )
    expect(screen.getByRole('button', { name: 'First' })).toHaveAttribute('data-testid', 'ask-conv-1')
    expect(screen.queryByTestId('subnav-item-conv-1')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Second' })).toHaveAttribute('data-testid', 'subnav-item-conv-2')
  })
})

describe('<SubNav> allowReselect', () => {
  it('lets a press on the pressed filter report its id, so the owner can clear it', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav
        aria-label="Clause filters"
        mode="filter"
        items={FILTERS}
        value="contracts"
        allowReselect
        onValueChange={onValueChange}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Contracts' }))
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('contracts')
    await user.click(screen.getByRole('button', { name: 'Policies' }))
    expect(onValueChange).toHaveBeenLastCalledWith('policies')
    expect(onValueChange).toHaveBeenCalledTimes(2)
  })

  it('is off by default: the pressed filter still swallows the press', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav aria-label="Clause filters" mode="filter" items={FILTERS} value="contracts" onValueChange={onValueChange} />,
    )
    await user.click(screen.getByRole('button', { name: 'Contracts' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('does nothing in links mode: the current link stays quiet', async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <SubNav
        aria-label="Settings sections"
        mode="links"
        items={SECTIONS}
        value="profile"
        allowReselect
        onValueChange={onValueChange}
      />,
    )
    await user.click(screen.getByRole('link', { name: 'Profile' }))
    expect(onValueChange).not.toHaveBeenCalled()
  })
})

describe('<SubNav> item dir', () => {
  it('sets dir on the label, for names a person typed', () => {
    render(
      <SubNav
        aria-label="Conversations"
        mode="filter"
        value={null}
        items={[
          { id: 'plain', label: 'Plain' },
          { id: 'user', label: 'ما هي شروط التجديد؟', dir: 'auto' },
        ]}
      />,
    )
    expect(screen.getByText('ما هي شروط التجديد؟')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('Plain')).not.toHaveAttribute('dir')
  })

  it('reaches the label of a two-line item and of a link', () => {
    render(
      <>
        <SubNav
          aria-label="Conversations"
          mode="filter"
          value={null}
          items={[{ id: 'c1', label: 'Renewals', description: 'Today', dir: 'auto' }]}
        />
        <SubNav aria-label="Sections" mode="links" value={null} items={[{ id: 's', label: 'Section', to: '/s', dir: 'ltr' }]} />
      </>,
    )
    expect(screen.getByText('Renewals')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('Today')).not.toHaveAttribute('dir')
    expect(screen.getByText('Section')).toHaveAttribute('dir', 'ltr')
  })
})

describe('<SubNav> heading', () => {
  it('names a filter group through the heading, in place of aria-label', () => {
    render(
      <SubNav
        aria-label="Clause jurisdictions"
        heading="Jurisdictions"
        mode="filter"
        items={FILTERS}
        value="all"
      />,
    )
    const group = screen.getByRole('group', { name: 'Jurisdictions' })
    expect(group).not.toHaveAttribute('aria-label')
    const heading = screen.getByText('Jurisdictions')
    expect(group).toHaveAttribute('aria-labelledby', heading.id)
    expect(heading.id).not.toBe('')
    expect(heading).toHaveClass('text-xs', 'font-medium', 'text-muted-foreground', 'px-2.5', 'pb-1')
    expect(screen.queryByRole('group', { name: 'Clause jurisdictions' })).not.toBeInTheDocument()
    // The heading is a label, not an item.
    expect(within(group).getAllByRole('button')).toHaveLength(3)
  })

  it('names a link list through the heading too', () => {
    render(
      <SubNav aria-label="Sections nav" heading="Sections" mode="links" items={SECTIONS} value="profile" />,
    )
    expect(screen.getByRole('navigation', { name: 'Sections' })).not.toHaveAttribute('aria-label')
  })

  it('two headed lists on one page keep distinct names', () => {
    render(
      <>
        <SubNav aria-label="a" heading="Jurisdictions" mode="filter" items={FILTERS} value="all" />
        <SubNav aria-label="b" heading="Tags" mode="filter" items={FILTERS} value={null} />
      </>,
    )
    const names = screen.getAllByRole('group').map((g) => g.getAttribute('aria-labelledby'))
    expect(new Set(names).size).toBe(2)
    expect(screen.getByRole('group', { name: 'Jurisdictions' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Tags' })).toBeInTheDocument()
  })

  it('without a heading nothing extra renders and aria-label names the list', () => {
    render(<SubNav aria-label="Clause filters" mode="filter" items={FILTERS} value="all" />)
    const group = screen.getByRole('group', { name: 'Clause filters' })
    expect(group).not.toHaveAttribute('aria-labelledby')
    expect(group.children).toHaveLength(3)
  })
})

describe('<SubNav> layout', () => {
  it('default (stackBelow 800): a wrapping row that becomes a column at the shell breakpoint, gap 2', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" />)
    const root = screen.getByTestId('subnav')
    expect(root).toHaveClass('flex', 'gap-0.5', 'flex-row', 'flex-wrap', 'shell:flex-col')
    expect(root).not.toHaveClass('min-[1101px]:flex-col')
  })

  it('stackBelow={800} is the same as the default', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" stackBelow={800} />)
    expect(screen.getByTestId('subnav')).toHaveClass('flex-row', 'flex-wrap', 'shell:flex-col')
  })

  it('stackBelow={1100}: the column starts at 1101px, not at the shell breakpoint', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" stackBelow={1100} />)
    const root = screen.getByTestId('subnav')
    expect(root).toHaveClass('flex', 'gap-0.5', 'flex-row', 'flex-wrap', 'min-[1101px]:flex-col')
    expect(root).not.toHaveClass('shell:flex-col')
  })

  it('no sticky classes unless asked for', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" />)
    const root = screen.getByTestId('subnav')
    expect(root.className).not.toMatch(/sticky/)
  })

  it('sticky: sticks from the shell breakpoint (stackBelow 800)', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" sticky />)
    const root = screen.getByTestId('subnav')
    expect(root).toHaveClass('shell:sticky', 'shell:top-0')
    expect(root).not.toHaveClass('min-[1101px]:sticky')
    expect(root).not.toHaveClass('sticky')
  })

  it('sticky with stackBelow={1100}: sticks from 1101px', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" sticky stackBelow={1100} />)
    const root = screen.getByTestId('subnav')
    expect(root).toHaveClass('min-[1101px]:sticky', 'min-[1101px]:top-0')
    expect(root).not.toHaveClass('shell:sticky')
  })

  it('the heading takes its own line when the list is a row', () => {
    render(
      <SubNav aria-label="Filters" heading="Tags" mode="filter" items={FILTERS} value="all" />,
    )
    expect(screen.getByText('Tags')).toHaveClass('w-full')
  })

  it('a long label cannot widen the item past its container', () => {
    render(<SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" />)
    expect(screen.getByRole('button', { name: 'Contracts' })).toHaveClass('min-w-0', 'max-w-full')
  })
})

describe('<SubNav> root props', () => {
  it('takes a className alongside its own classes', () => {
    render(
      <SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" className="w-[220px] mt-2" />,
    )
    expect(screen.getByTestId('subnav')).toHaveClass('w-[220px]', 'mt-2', 'flex', 'gap-0.5')
  })

  it('takes a data-testid override on the root, in both modes', () => {
    const { rerender } = render(
      <SubNav aria-label="Filters" mode="filter" items={FILTERS} value="all" data-testid="clause-nav" />,
    )
    expect(screen.getByTestId('clause-nav')).toBe(screen.getByRole('group', { name: 'Filters' }))
    expect(screen.queryByTestId('subnav')).not.toBeInTheDocument()
    rerender(
      <SubNav aria-label="Filters" mode="links" items={SECTIONS} value="profile" data-testid="settings-nav" />,
    )
    expect(screen.getByTestId('settings-nav')).toBe(screen.getByRole('navigation', { name: 'Filters' }))
    expect(screen.queryByTestId('subnav')).not.toBeInTheDocument()
  })
})

describe('<SubNav> accessibility', () => {
  it.each(AXE_MODES)('has no axe violations in %s', async (mode) => {
    const { container } = render(
      inMode(
        <div>
          <SubNav
            aria-label="Settings sections"
            mode="links"
            idleTone="muted"
            value="security"
            items={[
              { id: 'profile', label: 'Profile', icon: FileText, to: '/settings', search: { section: 'profile' } },
              { id: 'security', label: 'Security', icon: Shield, to: '/settings', search: { section: 'security' } },
              { id: 'inbox', label: 'Notifications', count: 3, to: '/settings', search: { section: 'n' } },
              { id: 'soon', label: 'Billing (soon)' },
            ]}
          />
          <SubNav
            aria-label="Clause filters"
            heading="Jurisdictions"
            mode="filter"
            size="sm"
            value="all"
            stackBelow={1100}
            sticky
            items={[
              { id: 'all', label: 'All clauses', count: 12 },
              { id: 'contracts', label: 'Contracts', count: 4 },
              { id: 'policies', label: 'Policies' },
            ]}
          />
          <SubNav
            aria-label="Conversations"
            mode="filter"
            value={null}
            items={[
              {
                id: 'c1',
                label: 'Contracts review',
                description: 'Asked 2 minutes ago',
                avatar: <span>CR</span>,
                testId: 'ask-conv-c1',
              },
              { id: 'c2', label: 'Retention policy', count: 2, description: 'Asked yesterday' },
            ]}
          />
        </div>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})
