import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Pencil, Trash2 } from 'lucide-react'

import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

// The router Link becomes a plain anchor whose href has the `$param` segments
// of `to` filled from `params`, so a test can see both reach the Link.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { forwardRef } = await import('react')
  type MockLinkProps = React.ComponentPropsWithoutRef<'a'> & {
    to?: string
    params?: Record<string, string>
  }
  return {
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    // Forwards its ref like the real Link: the menu's roving focus needs the node.
    Link: forwardRef<HTMLAnchorElement, MockLinkProps>(({ children, to, params, ...rest }, ref) => (
      <a
        ref={ref}
        href={(to ?? '').replace(/\$(\w+)/g, (_m, key: string) => params?.[key] ?? '')}
        {...rest}
      >
        {children}
      </a>
    )),
  }
})

const LABEL = 'More actions for Contracts'

function makeItems(onRename = vi.fn()): KebabItem[] {
  return [
    { id: 'open', label: 'Open', to: '/workspaces/$id', params: { id: 'ws-1' } },
    { id: 'rename', label: 'Rename', icon: Pencil, onSelect: onRename },
    {
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      disabled: true,
      separatorBefore: true,
      description: 'Under legal hold',
      onSelect: vi.fn(),
    },
  ]
}

async function openMenu(props: Partial<Parameters<typeof KebabMenu>[0]> = {}) {
  const user = userEvent.setup()
  const utils = render(<KebabMenu label={LABEL} items={makeItems()} {...props} />)
  await user.click(screen.getByRole('button', { name: LABEL }))
  return { user, ...utils }
}

describe('<KebabMenu>', () => {
  it('is a named menu button holding the three-dots icon', () => {
    render(<KebabMenu label={LABEL} items={makeItems()} />)
    const trigger = screen.getByRole('button', { name: LABEL })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('data-testid', 'kebab-menu')
    expect(trigger.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(trigger.querySelector('svg')).toHaveClass('lucide-more-horizontal')
  })

  it('md (default) is the 36px icon button, sm the 32px one; ghost is muted, outline is not', () => {
    const { rerender } = render(<KebabMenu label={LABEL} items={makeItems()} />)
    let trigger = screen.getByRole('button', { name: LABEL })
    expect(trigger).toHaveClass('h-9', 'w-9', 'text-muted-foreground', 'hover:bg-accent')
    expect(trigger).not.toHaveClass('border')

    rerender(<KebabMenu label={LABEL} items={makeItems()} size="sm" />)
    trigger = screen.getByRole('button', { name: LABEL })
    expect(trigger).toHaveClass('h-8', 'w-8', 'text-muted-foreground')
    expect(trigger).not.toHaveClass('h-9')

    rerender(<KebabMenu label={LABEL} items={makeItems()} triggerVariant="outline" />)
    trigger = screen.getByRole('button', { name: LABEL })
    expect(trigger).toHaveClass('border', 'bg-outline-bg', 'h-9', 'w-9')
    expect(trigger).not.toHaveClass('text-muted-foreground')
  })

  it('takes a className on the trigger and a data-testid override', () => {
    render(<KebabMenu label={LABEL} items={makeItems()} className="shrink-0" data-testid="ws-kebab" />)
    const trigger = screen.getByTestId('ws-kebab')
    expect(trigger).toBe(screen.getByRole('button', { name: LABEL }))
    expect(trigger).toHaveClass('shrink-0', 'text-muted-foreground')
    expect(screen.queryByTestId('kebab-menu')).not.toBeInTheDocument()
  })

  it('opens a 208px menu with the heading, then the items as menuitems in order', async () => {
    await openMenu({ heading: 'Contracts' })
    // Radix hides everything outside an open menu from assistive tech.
    const trigger = screen.getByRole('button', { name: LABEL, hidden: true })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    const menu = screen.getByRole('menu')
    expect(menu).toHaveClass('w-52', 'min-w-52', 'rounded-[10px]', 'border', 'bg-popover', 'p-1', 'shadow-md')
    const heading = within(menu).getByText('Contracts')
    expect(heading).toHaveClass('truncate', 'text-xs', 'font-medium', 'text-muted-foreground')
    expect(heading).toHaveAttribute('dir', 'auto')

    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((el) => el.getAttribute('data-testid'))).toEqual([
      'kebab-item-open',
      'kebab-item-rename',
      'kebab-item-delete',
    ])
    expect(items[0]).toHaveTextContent('Open')
    expect(items[1]).toHaveTextContent('Rename')
    expect(items[2]).toHaveTextContent('Delete')
  })

  it('has no heading when none is given', async () => {
    await openMenu()
    const menu = screen.getByRole('menu')
    expect(menu.firstElementChild).toBe(screen.getByTestId('kebab-item-open'))
  })

  it('puts a separator before the item flagged separatorBefore and nowhere else', async () => {
    await openMenu()
    const menu = screen.getByRole('menu')
    const separators = within(menu).getAllByRole('separator')
    expect(separators).toHaveLength(1)
    expect(separators[0]).toHaveClass('-mx-1', 'my-1', 'h-px', 'bg-border')
    expect(separators[0].nextElementSibling).toBe(screen.getByTestId('kebab-item-delete'))
  })

  it('selecting an item calls its onSelect once and closes the menu', async () => {
    const onRename = vi.fn()
    const user = userEvent.setup()
    render(<KebabMenu label={LABEL} items={makeItems(onRename)} />)
    await user.click(screen.getByRole('button', { name: LABEL }))
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(onRename).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('an item with `to` is a link: the href has the params, and it keeps the menuitem role', async () => {
    await openMenu()
    const open = screen.getByRole('menuitem', { name: 'Open' })
    expect(open.tagName).toBe('A')
    expect(open).toHaveAttribute('href', '/workspaces/ws-1')
    expect(open).toHaveAttribute('data-testid', 'kebab-item-open')
    expect(open).toHaveClass('min-h-8', 'rounded-[6px]')
  })

  it('a destructive item is red and shows the red wash on focus and hover', async () => {
    await openMenu()
    const del = screen.getByTestId('kebab-item-delete')
    expect(del).toHaveClass(
      'text-destructive', 'focus:bg-destructive/10', 'hover:bg-destructive/10', 'focus:text-destructive',
    )
    const rename = screen.getByTestId('kebab-item-rename')
    expect(rename).not.toHaveClass('text-destructive')
    expect(rename).toHaveClass('focus:bg-accent')
  })

  it('a disabled item is aria-disabled, never selects, and its description is its accessible description', async () => {
    const onDelete = vi.fn()
    const items = makeItems()
    items[2] = { ...items[2], onSelect: onDelete }
    const user = userEvent.setup()
    render(<KebabMenu label={LABEL} items={items} />)
    await user.click(screen.getByRole('button', { name: LABEL }))

    // The name is the label alone; the reason is the description, not the name.
    const del = screen.getByRole('menuitem', { name: 'Delete' })
    expect(del).toHaveAttribute('aria-disabled', 'true')
    expect(del).toHaveAccessibleDescription('Under legal hold')
    const reason = within(del).getByText('Under legal hold')
    expect(reason).toHaveClass('text-xs', 'text-muted-foreground')
    // The row is dimmed except for the reason, which has to stay legible.
    expect(del).toHaveClass('data-[disabled]:opacity-100')
    expect(within(del).getByText('Delete')).toHaveClass('opacity-50')
    expect(reason).not.toHaveClass('opacity-50')

    await user.click(del)
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('an item without a description has no aria-describedby', async () => {
    await openMenu()
    expect(screen.getByTestId('kebab-item-rename')).not.toHaveAttribute('aria-describedby')
  })

  it('a disabled item with `to` renders as a disabled item, not a navigable link', async () => {
    const user = userEvent.setup()
    render(
      <KebabMenu
        label={LABEL}
        items={[{ id: 'open', label: 'Open', to: '/workspaces/$id', params: { id: 'ws-1' }, disabled: true }]}
      />,
    )
    await user.click(screen.getByRole('button', { name: LABEL }))
    const open = screen.getByRole('menuitem', { name: 'Open' })
    expect(open).toHaveAttribute('aria-disabled', 'true')
    expect(open).not.toHaveAttribute('href')
  })

  it('Esc closes the menu and focus returns to the trigger', async () => {
    const { user } = await openMenu()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: LABEL })).toHaveFocus()
  })

  it('opens from the keyboard on the first item and walks the items with the arrow keys', async () => {
    const user = userEvent.setup()
    render(<KebabMenu label={LABEL} items={makeItems()} />)
    await user.tab()
    expect(screen.getByRole('button', { name: LABEL })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(screen.getByTestId('kebab-item-open')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByTestId('kebab-item-rename')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByTestId('kebab-item-open')).toHaveFocus()
  })

  it('aligns to the end by default, and to the start when asked', async () => {
    const { unmount } = await openMenu()
    expect(screen.getByRole('menu')).toHaveAttribute('data-align', 'end')
    unmount()

    await openMenu({ align: 'start' })
    expect(screen.getByRole('menu')).toHaveAttribute('data-align', 'start')
  })

  // An item can be drawn by its caller: a submenu, say (the document viewer's narrow More menu
  // carries the theme as one). It keeps its place and its separator; nothing else of it is drawn.
  it('draws an item\'s `node` in its place, after its separator, instead of a plain entry', async () => {
    const items: KebabItem[] = [
      { id: 'rename', label: 'Rename', onSelect: vi.fn() },
      { id: 'custom', label: '', separatorBefore: true, node: <div role="menuitem" data-testid="custom-node">Theme</div> },
      { id: 'delete', label: 'Delete', onSelect: vi.fn() },
    ]
    await openMenu({ items })
    const menu = screen.getByRole('menu')
    const node = within(menu).getByTestId('custom-node')
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Rename', 'Theme', 'Delete'])
    expect(node.previousElementSibling).toHaveAttribute('role', 'separator')
    expect(screen.queryByTestId('kebab-item-custom')).toBeNull()
  })

  it.each(AXE_MODES)('the open menu has no axe violations in %s', async (mode) => {
    const user = userEvent.setup()
    render(
      inMode(
        <KebabMenu label={LABEL} heading="Contracts" items={makeItems()} />,
        mode,
      ),
    )
    await user.click(screen.getByRole('button', { name: LABEL }))
    expect(screen.getByRole('menu')).toBeInTheDocument()
    // The menu is portalled to <body>, so axe runs there rather than on the
    // render container.
    await expectNoAxeViolations(document.body)
  })
})
